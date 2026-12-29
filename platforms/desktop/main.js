// Feigram 桌面版 Electron 主进程（macOS / Windows）
// 平台隔离原则：本文件只负责「壳 + 进程生命周期 + 本地安全边界」，
// 不修改任何共享内核代码；与 fnOS FPK / Docker 共用同一套 client/server/downloader。
"use strict";

const { app, BrowserWindow, Menu, Tray, dialog, shell, ipcMain } = require("electron");
const { autoUpdater } = require("electron-updater");
const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const APP_VERSION = app.getVersion();
let mainWindow = null;
let serverProc = null;
let downloaderProc = null;
let tray = null;
let shuttingDown = false;
let serverUrl = "";
let closeToTray = true;          // 关窗最小化到托盘（托盘菜单可切换，持久化）
let healthTimer = null;
let lastUnread = -1;

// 打包后外部资源位于 resources/feigram；源码运行时位于 platforms/desktop/.build/stage
function bundleRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "feigram")
    : path.join(__dirname, ".build", "stage");
}

/* ---------- 偏好持久化（userData/feigram-desktop.json） ---------- */
const prefsFile = () => path.join(app.getPath("userData"), "feigram-desktop.json");
function loadPrefs() {
  try {
    const prefs = JSON.parse(fs.readFileSync(prefsFile(), "utf8"));
    if (typeof prefs.closeToTray === "boolean") closeToTray = prefs.closeToTray;
    return prefs;
  } catch {
    return {};
  }
}
function savePrefs(patch) {
  try {
    fs.writeFileSync(prefsFile(), JSON.stringify({ ...loadPrefs(), ...patch }, null, 2));
  } catch (err) {
    console.warn("[feigram-desktop] savePrefs failed:", err.message);
  }
}

/* ---------- 窗口状态记忆（userData/window-state.json） ---------- */
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    if (s.width >= 960 && s.height >= 640) return s;
  } catch {
    // 首次运行
  }
  return null;
}
function saveWindowState(win) {
  try {
    const bounds = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      maximized: win.isMaximized()
    }, null, 2));
  } catch {
    // 保存失败不致命
  }
}

function findFreePort(preferred) {
  return new Promise((resolve, reject) => {
    const probe = (port) => {
      const srv = net.createServer();
      srv.once("error", (err) => {
        if (port !== 0 && err.code === "EADDRINUSE") probe(0);
        else reject(err);
      });
      srv.once("listening", () => {
        const chosen = srv.address().port;
        srv.close(() => resolve(chosen));
      });
      srv.listen(port, "127.0.0.1");
    };
    probe(preferred);
  });
}

function baseRuntimeEnv(ports, dataDir) {
  const root = bundleRoot();
  const downloadDir = path.join(dataDir, "downloads");
  const downloaderData = path.join(dataDir, "downloader");
  const secretFile = path.join(dataDir, "app-secret");
  for (const dir of [dataDir, downloadDir, downloaderData]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return {
    ...process.env,
    NODE_ENV: "production",
    // 桌面版只监听回环地址：FPK / Docker 未设此变量，仍是 0.0.0.0
    FEIGRAM_BIND_HOST: "127.0.0.1",
    APP_PORT: String(ports.server),
    APP_VERSION,
    APP_EDITION: "Feigram Desktop Edition",
    DATA_DIR: dataDir,
    DOWNLOAD_DIR: downloadDir,
    FEIGRAM_DOWNLOADER_PORT: String(ports.downloader),
    FEIGRAM_DOWNLOADER_URL: `http://127.0.0.1:${ports.downloader}`,
    FEIGRAM_DOWNLOADER_DATA: downloaderData,
    FEIGRAM_DOWNLOADER_SECRET_FILE: secretFile,
    FEIGRAM_BUILTIN_API_FILE: path.join(root, "server", "builtin-api.json")
  };
}

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch {
      // 网关仍在启动
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function startDownloader(env, root) {
  const exeName = process.platform === "win32" ? "feigram-downloader.exe" : "feigram-downloader";
  const bin = path.join(root, "bin", exeName);
  if (!fs.existsSync(bin)) {
    console.error("[feigram-desktop] Go downloader binary missing:", bin);
    return null;
  }
  const launch = () => {
    if (shuttingDown) return;
    const child = spawn(bin, [], { env, stdio: "ignore", windowsHide: true });
    downloaderProc = child;
    child.on("exit", (code) => {
      if (downloaderProc === child) downloaderProc = null;
      if (shuttingDown) return;
      console.warn(`[feigram-desktop] downloader exited (${code}), restarting in 3s`);
      setTimeout(launch, 3000);
    });
  };
  launch();
  return bin;
}

/* ---------- 下载活动外显：Win 任务栏不确定进度条 / mac Dock 进度条 ----------
   轮询 /api/health 的 sidecar.running（免鉴权公共端点），有任务在跑即外显。 */
function startHealthPulse() {
  clearInterval(healthTimer);
  healthTimer = setInterval(async () => {
    if (!mainWindow || shuttingDown) return;
    try {
      const res = await fetch(`${serverUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return;
      const health = await res.json();
      const running = Number(health?.sidecar?.running || 0);
      if (running > 0) mainWindow.setProgressBar(2); // 2 = 不确定进度（mac Dock / Win 任务栏均支持）
      else mainWindow.setProgressBar(0);
    } catch {
      mainWindow.setProgressBar(0);
    }
  }, 4000);
}

async function bootstrapRuntime() {
  const root = bundleRoot();
  const serverEntry = path.join(root, "server", "src", "index.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`找不到打包资源：${serverEntry}\n请先运行 platforms/desktop/build.sh`);
  }
  const dataDir = process.env.FEIGRAM_DATA_DIR || path.join(app.getPath("userData"), "data");
  const ports = {
    server: await findFreePort(Number(process.env.FEIGRAM_PREFERRED_PORT || 3088)),
    downloader: await findFreePort(Number(process.env.FEIGRAM_PREFERRED_DOWNLOADER_PORT || 3090))
  };
  const env = baseRuntimeEnv(ports, dataDir);
  serverUrl = `http://127.0.0.1:${ports.server}`;

  // Electron 自身内置 Node：用 ELECTRON_RUN_AS_NODE=1 直接拉起共享网关，
  // 避免额外捆绑一份 Node 运行时，也保持与 FPK/Docker 完全相同的启动入口。
  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: path.join(root, "server"),
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "ignore",
    windowsHide: true
  });
  serverProc.on("exit", (code) => {
    if (shuttingDown) return;
    console.error(`[feigram-desktop] Node gateway exited unexpectedly (${code})`);
    dialog.showErrorBox("Feigram 服务已停止", `本地网关意外退出（代码 ${code}），请重启应用。`);
    app.quit();
  });

  startDownloader(env, root);

  const ready = await waitForServer(serverUrl);
  if (!ready) throw new Error(`本地网关未能在预期时间内就绪：${serverUrl}`);
  console.log(`[feigram-desktop] ready at ${serverUrl}, data=${dataDir}`);
}

/* ---------- 托盘（mac 菜单栏 / Win 通知区） ---------- */
function trayIcon() {
  // 打包后 tray*.png 在 resources/feigram-tray/（extraResources）；
  // dev 模式在 platforms/desktop/build/ 下
  const name = process.platform === "darwin"
    ? "tray-Template.png" // 模板图：黑色剪影 + alpha，系统按菜单栏明暗自动反色（@2x 自动取）
    : "tray.png";
  const candidates = [
    path.join(__dirname, "build", name),
    process.resourcesPath ? path.join(process.resourcesPath, "feigram-tray", name) : ""
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  console.warn("[feigram-desktop] tray icon not found, using default:", name);
  return name;
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  try {
    tray = new Tray(trayIcon());
  } catch (err) {
    console.warn("[feigram-desktop] tray init failed:", err.message);
    return;
  }
  tray.setToolTip("Feigram");
  tray.on("click", () => {
    // mac 左键点击菜单栏图标默认弹菜单；Windows 无菜单时点击唤起窗口
    if (process.platform !== "darwin") showMainWindow();
  });
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: "显示 Feigram", click: showMainWindow },
    { type: "separator" },
    {
      label: "关闭窗口时最小化到托盘",
      type: "checkbox",
      checked: closeToTray,
      click: (item) => {
        closeToTray = item.checked;
        savePrefs({ closeToTray });
      }
    },
    { type: "separator" },
    {
      label: "检查更新",
      click: () => {
        if (!app.isPackaged) {
          dialog.showMessageBox({ type: "info", message: "开发模式不检查更新" });
          return;
        }
        autoUpdater.autoDownload = false;
        autoUpdater.checkForUpdatesAndNotify().catch((err) =>
          dialog.showMessageBox({ type: "info", message: `暂无更新或检查失败：${err.message}` })
        );
      }
    },
    { type: "separator" },
    { label: "退出 Feigram", click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
}

function buildMenu() {
  const template = [
    ...(process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" }
            ]
          }
        ]
      : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    {
      label: "Feigram",
      submenu: [
        {
          label: "打开数据目录",
          click: () => {
            const dir = process.env.FEIGRAM_DATA_DIR || path.join(app.getPath("userData"), "data");
            shell.openPath(dir);
          }
        },
        {
          label: "检查更新",
          click: () => {
            if (!app.isPackaged) {
              dialog.showMessageBox({ type: "info", message: "开发模式不检查更新" });
              return;
            }
            autoUpdater.autoDownload = false;
            autoUpdater.checkForUpdatesAndNotify();
          }
        },
        { type: "separator" },
        { role: "quit" }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------- 未读徽标 / 新消息提醒（渲染进程经 preload 桥上报） ---------- */
function applyBadge(count) {
  const n = Number(count) || 0;
  if (n === lastUnread) return;
  const grew = n > lastUnread;
  lastUnread = n;
  if (process.platform === "darwin") {
    if (app.dock) app.dock.setBadge(n > 0 ? String(n) : "");
  } else {
    // Windows：无全局徽标 API；窗口不可见或有遮挡时闪任务栏
    if (grew && mainWindow && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  }
}

ipcMain.on("badge", (_event, count) => applyBadge(count));

function createWindow() {
  const saved = loadWindowState();
  mainWindow = new BrowserWindow({
    width: saved?.width || 1280,
    height: saved?.height || 860,
    minWidth: 960,
    minHeight: 640,
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : {}),
    ...(saved?.maximized ? { maximized: true } : {}),
    title: "Feigram",
    backgroundColor: "#0f1117",
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
      webSecurity: true
    }
  });
  // 只加载本地回环地址；所有外部链接交系统浏览器，禁止窗口内跳转
  mainWindow.loadURL(serverUrl);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(serverUrl)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  let stateSaveTimer = null;
  const queueStateSave = () => {
    clearTimeout(stateSaveTimer);
    stateSaveTimer = setTimeout(() => { if (mainWindow) saveWindowState(mainWindow); }, 500);
  };
  mainWindow.on("move", queueStateSave);
  mainWindow.on("resize", queueStateSave);
  mainWindow.on("close", (event) => {
    saveWindowState(mainWindow);
    // 关窗最小化到托盘：仅隐藏窗口，后台下载与消息同步不受影响
    if (closeToTray && !shuttingDown) {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
    mainWindow = null;
  });
  mainWindow.on("focus", () => {
    // Windows：聚焦后停止任务栏闪烁
    if (process.platform !== "darwin") mainWindow.flashFrame(false);
  });
}

function stopChildren() {
  shuttingDown = true;
  clearInterval(healthTimer);
  for (const child of [downloaderProc, serverProc]) {
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        // 已退出
      }
    }
  }
  downloaderProc = null;
  serverProc = null;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  loadPrefs();

  app.on("second-instance", () => showMainWindow());

  app.whenReady().then(async () => {
    buildMenu();
    // mac Dock 右键菜单（托盘在 whenReady 后创建）
    if (process.platform === "darwin" && app.dock) {
      app.dock.setMenu(Menu.buildFromTemplate([{ label: "显示 Feigram", click: showMainWindow }]));
    }
    try {
      await bootstrapRuntime();
      createWindow();
      createTray();
      startHealthPulse();
      if (app.isPackaged) {
        autoUpdater.autoDownload = false;
        autoUpdater.checkForUpdatesAndNotify().catch((err) =>
          console.warn("[feigram-desktop] update check skipped:", err.message)
        );
      }
    } catch (error) {
      console.error(error);
      dialog.showErrorBox("Feigram 启动失败", error.message || String(error));
      stopChildren();
      app.quit();
    }
    app.on("activate", () => showMainWindow());
  });

  app.on("before-quit", stopChildren);
  app.on("window-all-closed", () => {
    // 开启关窗最小化时窗口只是隐藏，不会走到这里；此处保持原语义
    if (process.platform !== "darwin") app.quit();
  });
}
