// Feigram 桌面版 Electron 主进程（macOS / Windows）
// 平台隔离原则：本文件只负责「壳 + 进程生命周期 + 本地安全边界」，
// 不修改任何共享内核代码；与 fnOS FPK / Docker 共用同一套 client/server/downloader。
"use strict";

const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const APP_VERSION = app.getVersion();
let mainWindow = null;
let serverProc = null;
let downloaderProc = null;
let shuttingDown = false;
let serverUrl = "";

// 打包后外部资源位于 resources/feigram；源码运行时位于 platforms/desktop/.build/stage
function bundleRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "feigram")
    : path.join(__dirname, ".build", "stage");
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "Feigram",
    backgroundColor: "#0f1117",
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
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
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function stopChildren() {
  shuttingDown = true;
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
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    buildMenu();
    try {
      await bootstrapRuntime();
      createWindow();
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
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && serverUrl) createWindow();
    });
  });

  app.on("before-quit", stopChildren);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
