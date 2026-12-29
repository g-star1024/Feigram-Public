const fs = require("fs-extra");
const { t } = require("./i18n");
const path = require("path");
const { dataDir, ensureStore } = require("./store");
const { normalizeProxyUrl } = require("./proxyConfig");
const { builtinCredentials } = require("./builtinCredentials");

const settingsPath = path.join(dataDir, "settings.json");

// 单一事实源：登录前展示的 Telegram 服务条款与账号观察提示。
// 2.6.78 混合模式：应用随发布产物内置开发者自有的应用凭据（构建期注入，源码仓库不含），
// 用户可在设置中心换用自有的 api_id / api_hash。
const TELEGRAM_LEGAL_NOTICE = t("使用本应用即表示你已阅读并同意遵守 Telegram 服务条款。第三方客户端登录的账号会被 Telegram 自动观察；请勿滥用、刷量或违反平台规则，否则可能导致账号受限或封禁。本应用内置开发者自有的应用凭据，你也可以在设置中心换用自有的 api_id / api_hash（于 my.telegram.org 申请）。");

function envDefaults() {
  const dataRoot = process.env.DATA_DIR || "/data";
  return {
    appPassword: process.env.APP_PASSWORD || "",
    publicBaseUrl: process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${process.env.APP_PORT || 3088}`,
    telegramApiId: process.env.TELEGRAM_API_ID || "",
    telegramApiHash: process.env.TELEGRAM_API_HASH || "",
    cacheBaseDir: process.env.CACHE_BASE_DIR || process.env.DOWNLOAD_DIR || `${dataRoot}/downloads`,
    imageCacheDir: process.env.IMAGE_CACHE_DIR || "",
    videoCacheDir: process.env.VIDEO_CACHE_DIR || "",
    fileCacheDir: process.env.FILE_CACHE_DIR || "",
    cacheRetentionDays: process.env.CACHE_RETENTION_DAYS || "30",
    notificationEnabled: process.env.NOTIFICATION_ENABLED !== "false",
    notificationPreview: process.env.NOTIFICATION_PREVIEW !== "false",
    privacyOpenTelegramLinksInApp: process.env.PRIVACY_OPEN_TG_LINKS_IN_APP !== "false",
    privacyMediaPreview: process.env.PRIVACY_MEDIA_PREVIEW !== "false",
    messageShowSender: process.env.MESSAGE_SHOW_SENDER !== "false",
    foldersEnabled: process.env.FOLDERS_ENABLED !== "false",
    foldersShowArchived: process.env.FOLDERS_SHOW_ARCHIVED === "true",
    foldersAutoSelectFirst: process.env.FOLDERS_AUTO_SELECT_FIRST !== "false",
    playerMode: process.env.PLAYER_MODE || "browser",
    downloaderEngine: process.env.DOWNLOADER_ENGINE || "go-sidecar",
    downloaderSidecarUrl: process.env.FEIGRAM_DOWNLOADER_URL || "http://127.0.0.1:3090",
    // 网络代理：空表示回落到环境变量（ALL_PROXY / HTTPS_PROXY ...），都没有则直连。
    // 真正生效的是 Go 侧，这里保存的值会在保存设置时推送给 Go（见 index.js 的 pushProxyToSidecar）。
    proxyUrl: process.env.FEIGRAM_PROXY_URL || "",
    // 离开后锁定：关闭时不影响既有行为；开启后超过 idleLockMinutes 无真实交互需重新输入账户密码
    idleLockEnabled: process.env.FEIGRAM_IDLE_LOCK_ENABLED === "true",
    idleLockMinutes: process.env.FEIGRAM_IDLE_LOCK_MINUTES || "15"
  };
}

function sanitize(input = {}) {
  const retention = Math.max(1, Math.min(3650, Number(input.cacheRetentionDays || 30)));
  const idleMinutes = Math.max(1, Math.min(1440, Number(input.idleLockMinutes || 15)));
  const bool = (value, fallback) => value === undefined ? fallback : Boolean(value);
  return {
    appPassword: String(input.appPassword ?? "").trim(),
    publicBaseUrl: String(input.publicBaseUrl ?? "").trim(),
    telegramApiId: String(input.telegramApiId ?? "").trim(),
    telegramApiHash: String(input.telegramApiHash ?? "").trim(),
    cacheBaseDir: String(input.cacheBaseDir ?? "").trim(),
    imageCacheDir: String(input.imageCacheDir ?? "").trim(),
    videoCacheDir: String(input.videoCacheDir ?? "").trim(),
    fileCacheDir: String(input.fileCacheDir ?? "").trim(),
    cacheRetentionDays: String(Number.isFinite(retention) ? retention : 30),
    notificationEnabled: bool(input.notificationEnabled, true),
    notificationPreview: bool(input.notificationPreview, true),
    privacyOpenTelegramLinksInApp: bool(input.privacyOpenTelegramLinksInApp, true),
    privacyMediaPreview: bool(input.privacyMediaPreview, true),
    messageShowSender: bool(input.messageShowSender, true),
    foldersEnabled: bool(input.foldersEnabled, true),
    foldersShowArchived: bool(input.foldersShowArchived, false),
    foldersAutoSelectFirst: bool(input.foldersAutoSelectFirst, true),
    windowCloseConfirm: bool(input.windowCloseConfirm, false),
    playerMode: ["browser", "local"].includes(input.playerMode) ? input.playerMode : "browser",
    downloaderEngine: ["node", "go-sidecar"].includes(input.downloaderEngine) ? input.downloaderEngine : "go-sidecar",
    downloaderSidecarUrl: String(input.downloaderSidecarUrl ?? "http://127.0.0.1:3090").trim(),
    // 校验通过则存规范化结果；不通过则原样保留用户输入，
    // 让 Go 侧把具体原因通过 /api/state 的 proxy.error 报给界面，避免这里吞掉错误。
    proxyUrl: normalizeProxyUrl(input.proxyUrl).value,
    idleLockEnabled: bool(input.idleLockEnabled, false),
    idleLockMinutes: String(Number.isFinite(idleMinutes) ? idleMinutes : 15)
  };
}

// 2.6.78 混合模式：设置中心保存值 > 环境变量（fnOS 向导）> 内置凭据 > 空。
// 保存值/env 缺失（或历史 settings.json 里存了空串）时回落到构建期注入的内置凭据，
// 保证普通用户零配置可登录；用户一旦填写自有凭据则完全覆盖内置值。
async function applyBuiltinFallback(settings) {
  if (settings.telegramApiId && settings.telegramApiHash) return settings;
  const builtin = await builtinCredentials();
  if (builtin) {
    if (!settings.telegramApiId) settings.telegramApiId = String(builtin.apiId);
    if (!settings.telegramApiHash) settings.telegramApiHash = builtin.apiHash;
  }
  return settings;
}

async function readSettings() {
  await ensureStore();
  if (!(await fs.pathExists(settingsPath))) {
    return applyBuiltinFallback(await sanitize(envDefaults()));
  }
  const saved = await fs.readJson(settingsPath);
  const merged = sanitize({ ...envDefaults(), ...saved });
  return applyBuiltinFallback(merged);
}

async function writeSettings(input) {
  await ensureStore();
  const current = await readSettings();
  const next = sanitize({ ...current, ...input });
  await fs.writeJson(settingsPath, next, { spaces: 2 });
  return next;
}

async function settingsFileExists() {
  await ensureStore();
  return fs.pathExists(settingsPath);
}

function publicSettings(settings) {
  return {
    appPasswordSet: Boolean(settings.appPassword),
    publicBaseUrl: settings.publicBaseUrl,
    // M1.3 合规要求：登录弹窗必须展示 Telegram 服务条款与账号观察提示。
    // 此前字段从未输出，前端 legalNotice 恒为空——合规提示静默失效（2026-09-22 复盘发现）。
    telegramLegalNotice: t(TELEGRAM_LEGAL_NOTICE),
    telegramApiId: "",
    telegramApiIdSet: Boolean(settings.telegramApiId),
    telegramApiHashSet: Boolean(settings.telegramApiHash && !settings.telegramApiHash.includes("put-your")),
    cacheBaseDir: settings.cacheBaseDir,
    imageCacheDir: settings.imageCacheDir,
    videoCacheDir: settings.videoCacheDir,
    fileCacheDir: settings.fileCacheDir,
    cacheRetentionDays: settings.cacheRetentionDays,
    notificationEnabled: settings.notificationEnabled,
    notificationPreview: settings.notificationPreview,
    privacyOpenTelegramLinksInApp: settings.privacyOpenTelegramLinksInApp,
    privacyMediaPreview: settings.privacyMediaPreview,
    messageShowSender: settings.messageShowSender,
    foldersEnabled: settings.foldersEnabled,
    foldersShowArchived: settings.foldersShowArchived,
    foldersAutoSelectFirst: settings.foldersAutoSelectFirst,
    windowCloseConfirm: Boolean(settings.windowCloseConfirm),
    playerMode: settings.playerMode,
    downloaderEngine: settings.downloaderEngine,
    downloaderSidecarUrl: settings.downloaderSidecarUrl,
    proxyUrl: settings.proxyUrl,
    idleLockEnabled: Boolean(settings.idleLockEnabled),
    idleLockMinutes: settings.idleLockMinutes
  };
}

module.exports = {
  publicSettings,
  readSettings,
  settingsFileExists,
  writeSettings
};
