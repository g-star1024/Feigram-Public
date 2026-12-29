require("dotenv").config();

const path = require("path");
const { t, langMiddleware } = require("./i18n");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const { createServer } = require("http");
const { Server } = require("socket.io");
const {
  adminOnly,
  authMiddleware,
  bootstrap,
  bootstrapStatus,
  isSuperAdmin,
  login,
  publicUser,
  verifyUserTokenDetailed
} = require("./auth");
const { touchActivity } = require("./idleLock");
const { ensureStore, findUserByUsername, readUsers, safeId, upsertUser, writeUsers } = require("./store");
const { hashPassword } = require("./cryptoBox");
const { publicSettings, readSettings, writeSettings } = require("./settings");
const { maskProxyUrl } = require("./proxyConfig");
const { readAbout, readAnnouncements } = require("./releaseContent");
const { checkForUpdates, diagnostics, clearLog } = require("./diagnostics");
const downloaderSidecar = require("./downloaderSidecar");
const { migrateStore, schemaVersion } = require("./migrations");
const { rateLimit } = require("./rateLimit");
const { pickAccountsSummary, sidecarTaskCount } = require("./healthSummary");
const { startDefaultMonitor } = require("./nativeHealthMonitor");
const { startDefaultAutoUpgrade } = require("./transportAutoUpgrade");
const tg = require("./telegramService");

const port = Number(process.env.APP_PORT || 3088);
// M5.2 修复：/api/health 曾引用未定义的 serverVersion，导致该接口恒定 500。
const serverVersion = process.env.APP_VERSION || require("../package.json").version || "dev";
const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true }
});

app.use(cors({ origin: true, credentials: true }));
app.use(langMiddleware); // 请求级语言判定（X-Feigram-Lang），供 t() 本地化错误消息
app.use(express.json({ limit: "1mb" }));

function asyncRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };
}

// 网络出口在 Go 侧（MTProto 建连与媒体下载都在那里），
// 因此应用内配置的代理必须推送给 Go 才真正生效。
// 失败只告警不阻断：cmd/main 是「先起 Node、再起 Go sidecar」，
// 启动时 sidecar 可能还没就绪，所以启动路径带重试，保存设置时只试一次。
async function pushProxyToSidecar(settings, { attempts = 1, delayMs = 2000 } = {}) {
  const proxyUrl = String(settings?.proxyUrl || "");
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await downloaderSidecar.updateConfig({ proxyUrl });
    if (result && result.ok !== false) {
      console.log(
        `[proxy] 已同步代理到 Go 下载服务：${proxyUrl ? maskProxyUrl(proxyUrl) : "空（回落环境变量或直连）"}`
      );
      return true;
    }
    if (attempt === attempts) {
      console.warn(`[proxy] 同步代理到 Go 下载服务失败（已尝试 ${attempts} 次）：${result?.error || "未知原因"}`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
}

// M5.2：健康接口扩充 schemaVersion / transport / sidecar 状态 / 账户健康分布。
// M5.3：汇总逻辑已抽到 healthSummary.js（纯函数，可单测），此处只做装配。
app.get("/api/health", asyncRoute(async (_req, res) => {
  const [sidecarState, sidecarAccounts] = await Promise.all([
    downloaderSidecar.state(),
    downloaderSidecar.nativeAccounts()
  ]);
  const reachable = Boolean(sidecarState.ok);
  const transport = sidecarState.ok ? sidecarState.transport : undefined;
  const accounts = pickAccountsSummary(sidecarState, sidecarAccounts);
  res.json({
    ok: true,
    version: serverVersion,
    schemaVersion: reachable && sidecarState.schemaVersion !== undefined ? sidecarState.schemaVersion : schemaVersion(),
    transport,
    sidecar: {
      reachable,
      url: sidecarState.url || downloaderSidecar.baseUrl(),
      version: sidecarState.ok ? sidecarState.version : undefined,
      taskCount: sidecarTaskCount(sidecarState),
      running: sidecarState.ok ? sidecarState.running : undefined
    },
    // 网络代理的权威状态来自 Go 侧（MTProto dialer 与媒体 transport 都在那里）。
    // source: settings / env:<KEY> / none / invalid；address 已脱敏。
    proxy: sidecarState.ok ? sidecarState.proxy : undefined,
    accounts
  });
}));
app.get("/api/bootstrap/status", asyncRoute(bootstrapStatus));
app.post("/api/bootstrap", rateLimit({ windowMs: 60000, max: 5 }), asyncRoute(bootstrap));
app.post("/api/login", rateLimit({ windowMs: 60000, max: 12 }), asyncRoute(login));
app.get("/api/about", asyncRoute(async (_req, res) => res.json(readAbout())));

// M4.1：移除 Node 侧 GramJS 内部媒体桥（原 internal/media* 路由）；
// 媒体字节流改由 Go 原生 blob 端点（/api/accounts/:id/blob）提供，元数据由 Go 账户 API 提供。

app.use("/api", authMiddleware());

app.get("/api/me", asyncRoute(async (req, res) => {
  res.json(publicUser(req.user));
}));

// 离开后锁定：仅由前端真实用户交互触发的活动心跳推进 lastActiveAt，
// 后台轮询不会续期；超时后 authMiddleware 会直接拒绝并返回 IDLE_LOCKED。
app.post("/api/activity", asyncRoute(async (req, res) => {
  await touchActivity(req.tokenPayload?.jti, req.tokenPayload?.iat);
  res.json({ ok: true });
}));

app.get("/api/settings", asyncRoute(async (_req, res) => {
  res.json(publicSettings(await readSettings()));
}));

app.put("/api/settings", adminOnly, asyncRoute(async (req, res) => {
  const next = await writeSettings(req.body || {});
  await pushProxyToSidecar(next);
  res.json({ settings: publicSettings(next) });
}));

app.get("/api/admin/users", adminOnly, asyncRoute(async (_req, res) => {
  res.json((await readUsers()).map(publicUser));
}));

app.get("/api/admin/diagnostics", adminOnly, asyncRoute(async (_req, res) => {
  res.json(await diagnostics());
}));

// R4.5 · 清空日志文件（二次确认在前端完成）。仅允许 node / downloader 两个已知目标，路径由 diagnostics.clearLog 校验。
app.post("/api/admin/diagnostics/logs/clear", adminOnly, asyncRoute(async (req, res) => {
  const target = req.body && req.body.target;
  if (target !== "node" && target !== "downloader") {
    return res.status(400).json({ error: t("无效的日志目标") });
  }
  try {
    res.json(await clearLog(target));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}));

app.get("/api/admin/downloader", adminOnly, asyncRoute(async (_req, res) => {
  res.json(await downloaderSidecar.state());
}));

app.put("/api/admin/downloader/config", adminOnly, asyncRoute(async (req, res) => {
  res.json(await downloaderSidecar.updateConfig(req.body || {}));
}));

app.get("/api/admin/native-accounts", adminOnly, asyncRoute(async (_req, res) => {
  res.json(await tg.nativeAccounts());
}));

// 清理诊断页的残留 Go 记录（无对应应用内账号的孤儿记录）。
app.delete("/api/admin/native-accounts/:account", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.deleteOrphanNativeAccount(req.user.id, req.params.account));
}));

app.post("/api/admin/native-accounts/:account/health", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountHealth(req.user.id, req.params.account));
}));

// M2.4：GramJS → Go 一键迁移（路径 A）。
// 失败时显式回传 needsRelogin，前端据此降级到「路径 B：重新登录」。
// 这里自行捕获而不用 asyncRoute，是为了保留 needsRelogin 标记（统一错误中间件会丢弃它）。
app.post("/api/admin/native-accounts/:account/migrate", adminOnly, asyncRoute(async (req, res) => {
  try {
    res.json(await tg.migrateAccountToGo(req.user.id, req.params.account));
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message, needsRelogin: Boolean(error.needsRelogin) });
  }
}));

app.post("/api/admin/native-accounts/:account/login/start", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountLoginStart(req.user.id, req.params.account, req.body || {}));
}));

app.post("/api/admin/native-accounts/:account/login/qr-start", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountQRLoginStart(req.user.id, req.params.account, req.body || {}));
}));

app.post("/api/admin/native-accounts/:account/login/qr-status", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountQRLoginStatus(req.user.id, req.params.account, req.body || {}));
}));

app.post("/api/admin/native-accounts/:account/login/code", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountLoginCode(req.user.id, req.params.account, req.body || {}));
}));

app.post("/api/admin/native-accounts/:account/login/password", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.nativeAccountLoginPassword(req.user.id, req.params.account, req.body || {}));
}));

app.post("/api/admin/cache-speed-diagnostics", adminOnly, asyncRoute(async (req, res) => {
  res.json(await tg.silentCacheSpeedDiagnostics(req.user.id, req.body || {}));
}));

app.get("/api/admin/update-check", adminOnly, asyncRoute(async (_req, res) => {
  res.json(await checkForUpdates());
}));

app.post("/api/admin/users", adminOnly, asyncRoute(async (req, res) => {
  const { username, password, displayName, role } = req.body || {};
  if (!username || !password || String(password).length < 8) {
    res.status(400).json({ error: t("请输入 Feigram 账户和至少 8 位密码") });
    return;
  }
  if (await findUserByUsername(username)) {
    res.status(409).json({ error: t("Feigram 账户已存在") });
    return;
  }
  const isAdmin = role === "admin";
  const user = await upsertUser({
    id: safeId("user"),
    username: String(username).trim(),
    displayName: displayName || username,
    role: isAdmin ? "admin" : "user",
    superAdmin: isAdmin,
    disabled: false,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });
  res.json(publicUser(user));
}));

app.put("/api/admin/users/:id", adminOnly, asyncRoute(async (req, res) => {
  const users = await readUsers();
  const user = users.find((item) => item.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: t("Feigram 账户不存在") });
    return;
  }
  const superAdmin = isSuperAdmin(user);
  // 写操作再次校验权限与前置条件（不仅依赖入口隐藏）：
  // 超级管理员永不可禁用/降级；账户角色也不可通过编辑接口改动。
  if (superAdmin && (req.body.disabled === true || (req.body.role !== undefined && req.body.role !== "admin"))) {
    res.status(403).json({ error: t("超级管理员账户不能禁用或降级") });
    return;
  }
  if (req.body.role !== undefined && req.body.role !== user.role) {
    res.status(403).json({ error: t("账户角色不可修改，仅可创建 user 或 admin 账户") });
    return;
  }
  const next = {
    ...user,
    displayName: req.body.displayName ?? user.displayName,
    disabled: superAdmin ? false : (req.body.disabled === undefined ? user.disabled : Boolean(req.body.disabled))
  };
  if (req.body.password) {
    if (String(req.body.password).length < 8) {
      res.status(400).json({ error: t("密码至少需要 8 位") });
      return;
    }
    next.passwordHash = hashPassword(req.body.password);
  }
  await upsertUser(next);
  res.json(publicUser(next));
}));

// 仅 user 账户可删除；超级管理员受保护
app.delete("/api/admin/users/:id", adminOnly, asyncRoute(async (req, res) => {
  const users = await readUsers();
  const user = users.find((item) => item.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: t("Feigram 账户不存在") });
    return;
  }
  if (isSuperAdmin(user)) {
    res.status(403).json({ error: t("超级管理员账户不能删除") });
    return;
  }
  await writeUsers(users.filter((item) => item.id !== user.id));
  res.json({ ok: true });
}));

app.get("/api/announcements", asyncRoute(async (_req, res) => res.json(await readAnnouncements())));

app.get("/api/accounts", asyncRoute(async (req, res) => {
  res.json(await tg.listAccounts(req.user.id));
}));

app.delete("/api/accounts/:id", asyncRoute(async (req, res) => {
  await tg.logout(req.user.id, req.params.id);
  res.json({ ok: true });
}));

app.get("/api/chats", asyncRoute(async (req, res) => {
  const includeArchived = req.query.includeArchived === "1" || req.query.includeArchived === "true";
  res.json(await tg.listChats(req.user.id, req.query.account, req.query.query || "", includeArchived));
}));

app.get("/api/chats/:account/:peer/details", asyncRoute(async (req, res) => {
  res.json(await tg.chatDetails(req.user.id, req.params.account, req.params.peer));
}));

app.get("/api/chats/:account/:peer/media", asyncRoute(async (req, res) => {
  res.json(await tg.chatMedia(req.user.id, req.params.account, req.params.peer, {
    before: req.query.before,
    limit: req.query.limit
  }));
}));

app.post("/api/chats/:account/:peer/cache-large-videos", asyncRoute(async (req, res) => {
  res.json(await tg.cacheLargeVideosInChat(req.user.id, req.params.account, req.params.peer, io));
}));

// R4.60：后台缓存扫描状态查询（提交已改异步受理，前端轮询此接口取结果）。
app.get("/api/chats/:account/:peer/cache-large-videos", asyncRoute(async (req, res) => {
  res.json(tg.cacheLargeVideosStatus(req.user.id, req.params.account, req.params.peer));
}));

app.get("/api/folders", asyncRoute(async (req, res) => {
  res.json(await tg.listFolders(req.user.id, req.query.account));
}));

app.get("/api/messages", asyncRoute(async (req, res) => {
  res.json(await tg.listMessages(req.user.id, req.query.account, req.query.peer, req.query.limit, req.query.before, req.query.around));
}));

app.post("/api/messages", asyncRoute(async (req, res) => {
  const { account, peer, text } = req.body || {};
  if (!text || !text.trim()) {
    res.status(400).json({ error: t("消息不能为空") });
    return;
  }
  res.json(await tg.sendText(req.user.id, account, peer, text.trim()));
}));

app.post("/api/messages/callback", asyncRoute(async (req, res) => {
  const { account, peer, messageId, data } = req.body || {};
  res.json(await tg.clickMessageButton(req.user.id, account, peer, messageId, data));
}));

app.post("/api/resolve-link", asyncRoute(async (req, res) => {
  const { account, url } = req.body || {};
  res.json(await tg.resolveTelegramLink(req.user.id, account, url));
}));

app.get("/api/avatar/:account/:peer?", asyncRoute(async (req, res) => {
  const avatar = await tg.profilePhoto(req.user.id, req.params.account, req.params.peer || "__self");
  res.setHeader("Content-Type", avatar.contentType);
  res.setHeader("Cache-Control", "private, max-age=86400");
  // M4.2：Go 原生头像直接是内存缓冲，不经磁盘缓存。
  if (avatar.buffer) {
    res.send(avatar.buffer);
    return;
  }
  res.sendFile(avatar.filePath);
}));

app.get("/api/media/:account/:peer/:messageId", asyncRoute(async (req, res) => {
  if (req.query.inline === "1" && await tg.streamVideoMedia(req.user.id, req.params.account, req.params.peer, req.params.messageId, req.headers.range, res)) {
    return;
  }
  const media = await tg.downloadMedia(req.user.id, req.params.account, req.params.peer, req.params.messageId);
  const range = req.headers.range;
  if (media.blobUrl) {
    await tg.proxyBlob(res, media.blobUrl, { inline: req.query.inline === "1", fileName: media.fileName, range });
    return;
  }
  if (media.buffer) {
    res.setHeader("Content-Type", media.contentType);
    res.setHeader("Content-Length", media.size);
    res.setHeader("Cache-Control", media.cacheable ? "private, max-age=86400" : "no-store");
    res.setHeader("Content-Disposition", `${req.query.inline === "1" ? "inline" : "attachment"}; filename="${encodeURIComponent(media.fileName)}"`);
    res.send(media.buffer);
    return;
  }
  if (req.query.inline === "1") {
    if (range) {
      const [startText, endText] = range.replace(/bytes=/, "").split("-");
      const start = Number(startText);
      const end = Math.min(endText ? Number(endText) : media.size - 1, media.size - 1);
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${media.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Content-Type": media.contentType,
          "Cache-Control": "private, max-age=86400"
        });
        fs.createReadStream(media.filePath, { start, end }).pipe(res);
        return;
      }
    }
    res.setHeader("Content-Type", media.contentType);
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(media.fileName)}"`);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Length", media.size);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.sendFile(media.filePath);
    return;
  }
  res.download(media.filePath, media.fileName);
}));

app.get("/api/media/:account/:peer/:messageId/thumbnail", asyncRoute(async (req, res) => {
  const thumb = await tg.mediaThumbnail(req.user.id, req.params.account, req.params.peer, req.params.messageId);
  // 2.6.66：缩略图已本地化（磁盘缓存命中/落盘成功后返回文件或内存缓冲），
  // 不再经 proxyBlob 流式转发，且带 24h 客户端缓存——资源库翻回零请求秒开。
  if (thumb.buffer) {
    res.setHeader("Content-Type", thumb.contentType);
    res.setHeader("Content-Length", thumb.buffer.length);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.send(thumb.buffer);
    return;
  }
  if (thumb.blobUrl) {
    await tg.proxyBlob(res, thumb.blobUrl, { inline: true, fileName: thumb.fileName });
    return;
  }
  res.setHeader("Content-Type", thumb.contentType);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(thumb.filePath);
}));

app.post("/api/media/:account/:peer/:messageId/cache", asyncRoute(async (req, res) => {
  res.json(await tg.startDownloadTask(req.user.id, req.params.account, req.params.peer, req.params.messageId, io, { hidden: Boolean(req.body?.hidden) }));
}));

app.get("/api/downloads", asyncRoute(async (req, res) => {
  res.json(await tg.listDownloadTasks(req.user.id));
}));

app.get("/api/silent-cache", asyncRoute(async (req, res) => {
  res.json(await tg.silentCacheState(req.user.id));
}));

app.put("/api/silent-cache/control", asyncRoute(async (req, res) => {
  res.json(await tg.setSilentCacheControl(req.user.id, req.body || {}, io));
}));

app.post("/api/silent-cache/reorder", asyncRoute(async (req, res) => {
  res.json(await tg.reorderSilentCacheTasks(req.user.id, req.body?.orderedIds || [], io));
}));

app.post("/api/silent-cache/cancel", asyncRoute(async (req, res) => {
  res.json(await tg.cancelSilentCacheTasks(req.user.id, req.body?.ids || [], io));
}));

app.delete("/api/silent-cache/:id", asyncRoute(async (req, res) => {
  res.json(await tg.cancelSilentCacheTask(req.user.id, req.params.id, io));
}));

app.post("/api/downloads/:id/start", asyncRoute(async (req, res) => {
  res.json(await tg.resumeDownloadTask(req.user.id, req.params.id, io));
}));

app.post("/api/downloads/:id/cancel", asyncRoute(async (req, res) => {
  res.json(await tg.cancelDownloadTask(req.user.id, req.params.id, io));
}));

app.post("/api/downloads/:id/clear", asyncRoute(async (req, res) => {
  res.json(await tg.clearDownloadTask(req.user.id, req.params.id, io));
}));

app.delete("/api/downloads/:id", asyncRoute(async (req, res) => {
  res.json(await tg.deleteDownloadTask(req.user.id, req.params.id, io));
}));

app.use(express.static(path.join(__dirname, "..", "public")));
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token || "";
  const detail = await verifyUserTokenDetailed(token);
  if (detail && !detail.locked) {
    socket.user = detail.user;
    next();
    return;
  }
  next(new Error(detail?.locked ? t("Feigram 账户因长时间未操作已锁定，请重新输入账户密码") : t("未授权")));
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.user.id}`);

  socket.on("account:join", (accountId) => {
    if (accountId) socket.join(`account:${accountId}`);
  });

  socket.on("login:start", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.startLogin(socket.user.id, payload || {}) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  socket.on("login:code", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.completeCode(payload || {}, io) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  socket.on("login:password", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.completePassword(payload || {}, io) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  // R2.6.77：首登对话框扫码登录（对齐 Telegram Web 官方 QR 流程）
  socket.on("login:qr-start", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.startLoginQr(socket.user.id, payload || {}) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  socket.on("login:qr-status", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.qrLoginStatus(payload || {}, io) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  socket.on("login:qr-password", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.qrLoginPassword(payload || {}, io) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  socket.on("login:qr-cancel", async (payload, reply) => {
    try {
      reply({ ok: true, data: await tg.qrLoginCancel(payload || {}) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  // R4.66：后台缓存受理改走 WebSocket——受理本身同步秒回，但大群信息面板
  // 打开时浏览器同源 6 连接被媒体缩略图占满，HTTP POST 在浏览器内排队可超
  // 30s（2.6.43 实测仍报「提交失败：请求超时」）。复用已建立的长连接彻底
  // 绕开连接池竞争；socket 断开/未连接时前端自动回退 HTTP POST。
  socket.on("cache-large-videos:start", async (payload, reply) => {
    try {
      const { account, peer } = payload || {};
      if (!account || !peer) throw Object.assign(new Error(t("缺少 account/peer")), { status: 400 });
      reply({ ok: true, data: await tg.cacheLargeVideosInChat(socket.user.id, account, peer, io) });
    } catch (error) {
      reply({ ok: false, error: error.message });
    }
  });

  // M2.4：一键迁移到 Go（路径 A）。
  // 失败时回传 needsRelogin，前端据此降级为「路径 B：重新登录」。
  socket.on("account:migrate", async (payload, reply) => {
    try {
      const accountId = payload && payload.accountId;
      if (!accountId) throw Object.assign(new Error(t("缺少 accountId")), { status: 400 });
      reply({ ok: true, data: await tg.migrateAccountToGo(socket.user.id, accountId) });
    } catch (error) {
      reply({ ok: false, error: error.message, needsRelogin: Boolean(error.needsRelogin) });
    }
  });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({ error: error.message || t("服务器错误") });
});

ensureStore()
  .then(() => migrateStore())
  .then(() => {
    setInterval(() => {
      tg.cleanupCache().catch((error) => console.warn("Cache cleanup failed:", error.message));
    }, 24 * 60 * 60 * 1000).unref?.();
    setInterval(() => {
      try {
        tg.monitorSilentCacheTasks(io);
      } catch (error) {
        console.warn("Silent cache monitor failed:", error.message);
      }
    }, 30 * 1000).unref?.();
    // 平台隔离钩子：桌面版设 FEIGRAM_BIND_HOST=127.0.0.1 收紧本地监听；
    // 飞牛 FPK 与 Docker 未设置该变量，维持原有 0.0.0.0 行为不变。
    const bindHost = process.env.FEIGRAM_BIND_HOST || "0.0.0.0";
    server.listen(port, bindHost, () => {
      console.log(`Feigram Public is listening on http://${bindHost}:${port}`);
      // R4.1：启动账号状态巡检，状态变化经 socket 推给对应用户。
      const healthMonitor = startDefaultMonitor(io);
      healthMonitor.start();
      // R4.2：有账号 healthy 后自动把媒体源从 HTTP 桥接升级到 Go 原生 MTProto。
      const transportUpgrade = startDefaultAutoUpgrade({
        io,
        state: downloaderSidecar.state,
        nativeAccounts: downloaderSidecar.nativeAccounts,
        updateConfig: downloaderSidecar.updateConfig
      });
      const upgradeTimer = setInterval(() => {
        transportUpgrade.check().catch((error) =>
          console.warn("Transport auto-upgrade failed:", error.message));
      }, 30 * 1000);
      upgradeTimer.unref?.();
      // 把应用内代理下发给 Go（sidecar 通常还在启动中，故带重试）。
      readSettings()
        .then((settings) => pushProxyToSidecar(settings, { attempts: 8, delayMs: 2500 }))
        .catch((error) => console.warn(`[proxy] 读取设置失败：${error.message}`));
      tg.restoreBackgroundTasks(io)
        .catch((error) => console.warn("Download task restore failed:", error.message))
        .then(() => tg.cleanupCache().catch((error) => console.warn("Cache cleanup failed:", error.message)));
    });
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
