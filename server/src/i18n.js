/**
 * 服务端 i18n：错误/状态消息中英双语。
 *
 * 设计：
 * - 语言判定按请求生效：客户端每个 API 请求带 `X-Feigram-Lang: zh|en` 头，
 *   由 langMiddleware 写入 AsyncLocalStorage，请求链内所有 t() 读取同一语言。
 * - 字典键即中文原文（zh 直接返回键本身），en 查字典、缺失回落中文。
 * - 后台任务（脱离请求上下文，如静默缓存下载循环）读不到请求语言时回落 zh。
 * - t(text, params) 支持 {p0} {p1}… 占位符，与客户端 i18n 约定一致。
 */
const { AsyncLocalStorage } = require("async_hooks");

const als = new AsyncLocalStorage();

/** zh→en 字典：键 = 中文原文，值 = 英文译文 */
const DICT = {
  // ---------- 通用 ----------
  "服务器错误": "Server error",
  "未授权": "Unauthorized",
  "请求过于频繁，请稍后再试": "Too many requests, please try again later",
  // ---------- 认证 ----------
  "请输入 Feigram 账户和至少 8 位密码": "Enter your Feigram account and a password of at least 8 characters",
  "Feigram 账户已存在": "This Feigram account already exists",
  "Feigram 账户不存在": "Feigram account not found",
  "Feigram 账户或密码不正确": "Incorrect Feigram account or password",
  "Feigram 账户因长时间未操作已锁定，请重新输入账户密码": "Feigram account locked after being idle; enter your account password to continue",
  "超级管理员账户不能禁用或降级": "The super administrator account cannot be disabled or demoted",
  "超级管理员账户不能删除": "The super administrator account cannot be deleted",
  "账户角色不可修改，仅可创建 user 或 admin 账户": "Account role cannot be changed; create a user or admin account instead",
  "密码至少需要 8 位": "Password must be at least 8 characters",
  "管理员已创建": "Admin account already exists",
  "请先输入应用访问密码": "Enter the app access password first",
  "需要管理员权限": "Admin privileges required",
  // ---------- Telegram 登录 ----------
  "Telegram API 凭据未配置：当前构建未内置应用凭据，且未在设置中心填写。请在管理员后台填写自有的 api_id / api_hash（my.telegram.org 申请），缺失凭据时拒绝启动登录。": "Telegram API credentials are not configured: this build ships without application credentials and none were set in the admin panel. Provide your own api_id / api_hash (apply at my.telegram.org) in the admin panel; login is refused while credentials are missing.",
  "登录流程已过期，请重新发送验证码": "Login session expired, please resend the code",
  "登录流程已过期，请重新开始": "Login session expired, please start over",
  "验证码提交后登录未完成，请重试": "Login did not complete after submitting the code, please retry",
  "密码提交后登录未完成": "Login did not complete after submitting the password",
  "请输入两步验证密码": "Enter your two-step verification password",
  "当前 QR 登录流程不在密码校验阶段": "The QR login flow is not in the password stage",
  "账号不存在": "Account not found",
  "该账号需重新登录以升级到原生模式（Feigram 已移除旧版 GramJS 客户端）": "This account must sign in again to upgrade to native mode (Feigram has removed the legacy GramJS client)",
  "该记录仍关联着应用内账号，请用「退出登录」清理": "This record is still linked to an in-app account; remove it via Sign out first",
  "该账号没有可迁移的 GramJS session，请直接重新登录": "This account has no GramJS session to migrate; just sign in again",
  "GramJS session 解密结果为空，请直接重新登录": "GramJS session decrypted to empty; please sign in again",
  "迁移失败，请改用重新登录": "Migration failed, please sign in again instead",
  "迁移超时，请改用重新登录": "Migration timed out, please sign in again instead",
  "迁移失败": "Migration failed",
  "会话列表加载超时（超过 65 秒）。网络可能不通，请在「设置 → 网络代理」核对地址与端口，或稍后重试": "Chat list timed out (over 65s). The network may be down — check the address and port under Settings → Proxy, or retry later",
  "文件夹列表加载超时（超过 45 秒）。Go 下载服务可能正在启动或繁忙，请稍后重试": "Folder list timed out (over 45s). The Go download service may be starting or busy — retry later",
  "找不到会话，可能已退出该群组、会话已被删除，或 Telegram 暂时无法解析该会话": "Chat not found — you may have left the group, the chat may be deleted, or Telegram cannot resolve it right now",
  "这个按钮暂不支持点击": "This button is not supported yet",
  "这条消息没有可下载媒体": "This message has no downloadable media",
  // ---------- 媒体 / 缩略图 ----------
  "缩略图不可用": "Thumbnail unavailable",
  "缩略图为空": "Thumbnail is empty",
  "缩略图暂不可用（Telegram 限流保护中）：{p0}": "Thumbnail temporarily unavailable (Telegram flood protection active): {p0}",
  "缩略图不可用：{p0}": "Thumbnail unavailable: {p0}",
  "请稍后刷新资源库": "refresh the library later",
  "上游 {p0}": "upstream {p0}",
  "暂无头像": "No avatar yet",
  // ---------- 任务 ----------
  "找不到后台缓存任务": "Background cache task not found",
  "找不到下载任务": "Download task not found",
  "Go 下载服务已接管队列与文件写入；诊断显示 Go 任务聚合速度。": "The Go download service has taken over the queue and file writing; diagnostics show the aggregate Go task speed.",
  "缺少 account/peer": "Missing account/peer",
  "缺少 accountId": "Missing accountId",
  "消息不能为空": "Message cannot be empty",
  // ---------- 日志 / 诊断 ----------
  "无效的日志目标": "Invalid log target",
  "未配置日志文件路径，无法清空": "Log file path not configured; cannot clear",
  "日志路径非法，已拒绝清空": "Invalid log path; clearing refused",
  "Go 下载服务不可达": "Go download service unreachable",
  "Go 下载服务无响应": "Go download service not responding",
  // ---------- 网络代理 ----------
  "代理地址无法解析，示例：socks5://127.0.0.1:7890": "Cannot parse proxy address, e.g. socks5://127.0.0.1:7890",
  "不支持的代理协议 {p0}（仅支持 socks5 / socks5h / http / https）": "Unsupported proxy protocol {p0} (only socks5 / socks5h / http / https)",
  "代理地址缺少主机名": "Proxy address is missing a hostname",
  "代理地址的主机名无效，请填写 IPv4/IPv6/域名": "Invalid hostname in proxy address; use IPv4/IPv6/domain",
  "代理地址缺少端口，请写完整（如 socks5://127.0.0.1:7890）": "Proxy address is missing a port; write it in full (e.g. socks5://127.0.0.1:7890)",
  "代理地址不应包含路径": "Proxy address should not contain a path",
  "应用内设置": "Set in app",
  "未启用（直连）": "Not enabled (direct connection)",
  "配置无效": "Invalid configuration",
  "环境变量 {p0}": "Environment variable {p0}",
  // ---------- 条款 ----------
  "使用本应用即表示你已阅读并同意遵守 Telegram 服务条款。第三方客户端登录的账号会被 Telegram 自动观察；请勿滥用、刷量或违反平台规则，否则可能导致账号受限或封禁。本应用内置开发者自有的应用凭据，你也可以在设置中心换用自有的 api_id / api_hash（于 my.telegram.org 申请）。": "By using this app you acknowledge that you have read and agree to comply with the Telegram Terms of Service. Accounts signed in via a third-party client are automatically observed by Telegram; do not abuse, spam or violate platform rules, or your account may be restricted or banned. This app ships with application credentials registered by its developer; you can also switch to your own api_id / api_hash (apply at my.telegram.org) in the admin panel.",
  "无效的语言": "Invalid language"
};

/** 当前请求语言（"zh" | "en"），默认 zh */
function getRequestLang() {
  const store = als.getStore();
  return store && store.lang === "en" ? "en" : "zh";
}

/**
 * 翻译。zh 直接返回原文；en 查字典、缺失回落中文。
 * @param {string} text 中文原文（可含 {p0} 占位符）
 * @param {Record<string, unknown>} [params] 占位符参数
 * @returns {string}
 */
function t(text, params) {
  const lang = getRequestLang();
  let out = lang === "en" ? (Object.prototype.hasOwnProperty.call(DICT, text) ? DICT[text] : text) : text;
  if (params) {
    out = out.replace(/\{(p\d+)\}/g, (m, k) => (params[k] !== undefined ? String(params[k]) : m));
  }
  return out;
}

/** Express 中间件：从 X-Feigram-Lang 头判定请求语言并绑定到当前异步链 */
function langMiddleware(req, res, next) {
  const raw = String(req.headers["x-feigram-lang"] || "").trim().toLowerCase();
  const lang = raw === "en" ? "en" : "zh";
  als.run({ lang }, () => next());
}

module.exports = { t, langMiddleware, getRequestLang, DICT };
