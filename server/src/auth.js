const crypto = require("crypto");
const { t } = require("./i18n");
const { findUserByUsername, getSecret, readUsers, safeId, upsertUser } = require("./store");
const { hashPassword, verifyPassword } = require("./cryptoBox");
const { isIdleLocked, touchActivity } = require("./idleLock");
const { readSettings } = require("./settings");

async function makeUserToken(userId) {
  const secret = await getSecret();
  const payloadObj = {
    userId,
    // jti：每次登录唯一，用于按会话追踪「最后真实活动时间」（离开后锁定）
    jti: crypto.randomBytes(8).toString("hex"),
    iat: Date.now()
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  await touchActivity(payloadObj.jti, payloadObj.iat);
  return `${payload}.${sig}`;
}

async function parseUserToken(token) {
  if (!token || !token.includes(".")) return null;
  const secret = await getSecret();
  const [payload, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  if (Buffer.from(sig).length !== Buffer.from(expected).length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return parsed && parsed.userId ? parsed : null;
  } catch {
    return null;
  }
}

async function verifyUserTokenDetailed(token) {
  const parsed = await parseUserToken(token);
  if (!parsed) return null;
  const user = (await readUsers()).find((item) => item.id === parsed.userId);
  if (!user) return null;
  // 超级管理员账户受保护，任何情况下都不允许被禁用
  if (user.disabled && !isSuperAdmin(user)) return null;
  const locked = await isIdleLocked(parsed, await readSettings());
  return { user, locked, payload: parsed };
}

async function verifyUserToken(token) {
  const detail = await verifyUserTokenDetailed(token);
  return detail ? detail.user : null;
}

function isSuperAdmin(user) {
  return Boolean(user && (user.superAdmin === true || user.role === "admin"));
}

async function login(req, res) {
  const { username, password } = req.body || {};
  const user = await findUserByUsername(username);
  if (!user || user.disabled || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: t("Feigram 账户或密码不正确") });
    return;
  }
  res.json({ token: await makeUserToken(user.id), user: publicUser(user) });
}

async function bootstrap(req, res) {
  if ((await readUsers()).length > 0) {
    res.status(403).json({ error: t("管理员已创建") });
    return;
  }
  const { username, password } = req.body || {};
  if (!username || !password || String(password).length < 8) {
    res.status(400).json({ error: t("请输入 Feigram 账户和至少 8 位密码") });
    return;
  }
  const user = await upsertUser({
    id: safeId("user"),
    username: String(username).trim(),
    displayName: "Administrator",
    role: "admin",
    superAdmin: true,
    disabled: false,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });
  res.json({ token: await makeUserToken(user.id), user: publicUser(user) });
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role || "user",
    superAdmin: isSuperAdmin(user),
    disabled: Boolean(user.disabled),
    createdAt: user.createdAt
  };
}

function authMiddleware() {
  return async (req, res, next) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : req.query.token || "";
    const detail = await verifyUserTokenDetailed(token);
    if (detail?.locked) {
      res.status(401).json({
        error: t("Feigram 账户因长时间未操作已锁定，请重新输入账户密码"),
        code: "IDLE_LOCKED"
      });
      return;
    }
    if (detail) {
      req.user = detail.user;
      req.tokenPayload = detail.payload;
      next();
      return;
    }
    res.status(401).json({ error: t("请先输入应用访问密码") });
  };
}

function adminOnly(req, res, next) {
  if (req.user?.role === "admin") {
    next();
    return;
  }
  res.status(403).json({ error: t("需要管理员权限") });
}

async function bootstrapStatus(_req, res) {
  res.json({ required: (await readUsers()).length === 0 });
}

module.exports = {
  adminOnly,
  authMiddleware,
  bootstrap,
  bootstrapStatus,
  isSuperAdmin,
  login,
  makeUserToken,
  parseUserToken,
  publicUser,
  verifyUserToken,
  verifyUserTokenDetailed
};
