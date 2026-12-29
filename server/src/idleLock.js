/**
 * 离开后锁定：按 token 的 jti 记录「最后一次真实用户活动」时间。
 *
 * 设计要点：
 * - 只有 POST /api/activity（由前端真实交互触发）会推进活动时间，
 *   后台轮询 / 日志拉取等自动请求不刷新，避免长时间离开被静默续期；
 * - 活动时间落盘到 data/activity.json，服务重启后不误锁；
 * - 写盘节流 2s，内存即时更新，避免高频交互打爆磁盘。
 */
const fs = require("fs-extra");
const path = require("path");
const { dataDir, ensureStore } = require("./store");

const activityPath = path.join(dataDir, "activity.json");
let cache = null;
let dirty = false;
let flushTimer = null;

async function load() {
  if (cache) return cache;
  await ensureStore();
  try {
    const parsed = await fs.readJson(activityPath);
    cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    cache = {};
  }
  return cache;
}

async function flush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!dirty || !cache) return;
  const snapshot = { ...cache };
  dirty = false;
  try {
    await fs.writeJson(activityPath, snapshot, { spaces: 2 });
  } catch (err) {
    dirty = true;
    console.warn(`[idle-lock] 写活动时间失败：${err.message}`);
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flush().catch(() => {});
  }, 2000);
  if (flushTimer.unref) flushTimer.unref();
}

async function touchActivity(jti, fallbackIat = 0) {
  if (!jti) return;
  const map = await load();
  const now = Date.now();
  const prev = Number(map[jti] || fallbackIat || 0);
  if (now - prev < 3000) return;
  map[jti] = now;
  dirty = true;
  scheduleFlush();
}

async function isIdleLocked(payload, settings) {
  if (!settings || !settings.idleLockEnabled) return false;
  const minutes = Number(settings.idleLockMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return false;
  const map = await load();
  const last = Math.max(Number(payload?.iat || 0), Number(map?.[payload?.jti] || 0));
  if (!last) return false;
  return Date.now() - last > minutes * 60 * 1000;
}

async function removeActivity(entries) {
  if (!entries || !entries.length) return;
  const map = await load();
  let changed = false;
  for (const jti of entries) {
    if (map[jti] !== undefined) {
      delete map[jti];
      changed = true;
    }
  }
  if (changed) {
    dirty = true;
    await flush();
  }
}

module.exports = {
  flush,
  isIdleLocked,
  removeActivity,
  touchActivity
};
