const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// 独立数据目录，避免污染真实 data/ 与并行测试文件
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "feigram-admin-security-"));
process.env.DATA_DIR = tmp;

const { bootstrap, isSuperAdmin, login, makeUserToken, publicUser, verifyUserTokenDetailed } = require("../src/auth");
const { readSettings, writeSettings } = require("../src/settings");
const { readUsers, upsertUser, writeUsers } = require("../src/store");
const { isIdleLocked, touchActivity } = require("../src/idleLock");
const { hashPassword } = require("../src/cryptoBox");

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

test("bootstrap 创建超级管理员，账户文案已统一为 Feigram 账户", async () => {
  const res = mockRes();
  await bootstrap({ body: { username: "admin", password: "admin12345" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.role, "admin");
  assert.equal(res.body.user.superAdmin, true);
  assert.equal(isSuperAdmin(res.body.user), true);

  const bad = mockRes();
  await login({ body: { username: "admin", password: "wrong-password" } }, bad);
  assert.equal(bad.statusCode, 401);
  assert.match(bad.body.error, /Feigram 账户/);
  assert.doesNotMatch(bad.body.error, /飞牛/);

  const shortPwd = mockRes();
  await bootstrap({ body: { username: "x", password: "123" } }, shortPwd);
  assert.equal(shortPwd.statusCode, 403);
});

test("超级管理员受保护，普通 user 可禁用/删除", async () => {
  const users = await readUsers();
  const admin = users[0];
  assert.equal(publicUser(admin).superAdmin, true);

  // 模拟后台写操作的前置校验（与 server/src/index.js PUT/DELETE 一致）
  assert.equal(isSuperAdmin(admin), true);
  const regular = await upsertUser({
    id: "user_test_1",
    username: "tester",
    displayName: "Tester",
    role: "user",
    disabled: false,
    passwordHash: hashPassword("test12345"),
    createdAt: new Date().toISOString()
  });
  assert.equal(isSuperAdmin(regular), false);

  await writeUsers((await readUsers()).map((item) => item.id === regular.id ? { ...item, disabled: true } : item));
  assert.equal((await readUsers()).find((item) => item.id === regular.id).disabled, true);
  await writeUsers((await readUsers()).filter((item) => item.id !== regular.id));
  assert.equal((await readUsers()).some((item) => item.id === regular.id), false);
});

test("离开后锁定：设置范围与按 jti 的活动超时判定", async () => {
  const s1 = await writeSettings({ idleLockEnabled: true, idleLockMinutes: 1 });
  assert.equal(s1.idleLockEnabled, true);
  assert.equal(s1.idleLockMinutes, "1");

  const s2 = await writeSettings({ idleLockMinutes: 99999 });
  assert.equal(s2.idleLockMinutes, "1440");
  assert.equal((await readSettings()).idleLockEnabled, true);
  await writeSettings({ idleLockMinutes: 1 });

  const adminId = (await readUsers())[0].id;
  const token = await makeUserToken(adminId);
  const detail = await verifyUserTokenDetailed(token);
  assert.ok(detail && !detail.locked, "刚登录不应锁定");

  // 模拟超过 1 分钟未活动的旧会话（无活动时间记录，回落到登录 iat）
  const old = Date.now() - 2 * 60 * 1000;
  assert.equal(await isIdleLocked({ jti: "stale-session", iat: old }, await readSettings()), true);
  assert.equal(await isIdleLocked({ jti: "stale-session", iat: old }, { ...s2, idleLockEnabled: false }), false);
  // 真实交互刷新后，同一会话不再锁定
  await touchActivity(detail.payload.jti);
  assert.equal(await isIdleLocked(detail.payload, await readSettings()), false);

  // 关闭锁定后恢复访问
  await writeSettings({ idleLockEnabled: false });
  assert.equal((await verifyUserTokenDetailed(token)).locked, false);
});
