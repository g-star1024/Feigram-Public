import React from "react";

/*
 * 2.6.62：缩略图内存 blob 缓存（对齐 Telegram Web A 的多级缓存策略）。
 *
 * 背景：切换/返回会话时 <img> 即使命中浏览器 HTTP 缓存，也要重新发起请求并
 * 重新解码（长会话成片图片时明显卡顿）。Telegram Web A 把媒体以 blob 存入
 * 多级缓存、用 objectURL 直接渲染，做到「回访零请求零解码等待」。
 *
 * 实现（轻量版）：
 * - L1 内存：Map LRU（150 条）持有 objectURL；getThumbnailObjectUrlSync 命中即
 *   返回，图片可直接渲染（不占 mediaQueue 并发名额）。
 * - L2 浏览器 HTTP 缓存：首次加载后由 prefetchThumbnailBlob 再 fetch 一次
 *   （命中 HTTP 缓存，几乎零成本）转 blob 入 L1，供下次回访使用。
 * - lease 引用计数：正在被 <img> 使用的 objectURL 不 revoke；驱逐只挑
 *   leases === 0 的最旧条目，杜绝「用着用着变成裂图」。
 * - 全部静默兜底：blob 转换失败返回 null，调用方回退直连 URL 渲染。
 */

const MAX_THUMBNAIL_CACHE = 150;
const MAX_CONCURRENT_FETCH = 4;

const cache = new Map(); // key -> { url, leases }
let activeFetches = 0;
const fetchWaiters = [];

function thumbnailKey(accountId, chatId, messageId) {
  return `${accountId}:${chatId}:${messageId}`;
}

// LRU 淘汰：从最旧端找第一个无引用条目删除并 revoke objectURL。
function pruneCache() {
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_THUMBNAIL_CACHE) break;
    if (entry.leases > 0) continue;
    cache.delete(key);
    try { URL.revokeObjectURL(entry.url); } catch { /* 静默 */ }
  }
}

// 命中返回 objectURL（并 +1 lease，调用方用完必须 releaseThumbnailLease），未命中返回 null。
export function getThumbnailObjectUrlSync(accountId, chatId, messageId) {
  const key = thumbnailKey(accountId, chatId, messageId);
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry); // LRU：移到最新端
  entry.leases += 1;
  return entry.url;
}

export function releaseThumbnailLease(accountId, chatId, messageId) {
  const entry = cache.get(thumbnailKey(accountId, chatId, messageId));
  if (entry) entry.leases = Math.max(0, entry.leases - 1);
  pruneCache();
}

// 后台把缩略图转 blob 入 L1 缓存（命中浏览器 HTTP 缓存，成本≈0）。
// 已缓存/已在抓取时直接返回；失败静默。
export function prefetchThumbnailBlob(accountId, chatId, messageId, srcUrl) {
  if (!srcUrl) return;
  const key = thumbnailKey(accountId, chatId, messageId);
  if (cache.has(key)) return;

  const run = async () => {
    activeFetches += 1;
    try {
      const response = await fetch(srcUrl, { credentials: "same-origin" });
      if (!response.ok) return;
      const blob = await response.blob();
      if (!blob || !blob.type.startsWith("image/") || blob.size > 2 * 1024 * 1024) return;
      if (cache.has(key)) return; // 并发窗口内已被别人写入
      cache.set(key, { url: URL.createObjectURL(blob), leases: 0 });
      pruneCache();
    } catch { /* 静默：下次仍走直连渲染 */ }
    finally {
      activeFetches -= 1;
      const next = fetchWaiters.shift();
      if (next) next();
    }
  };

  if (activeFetches < MAX_CONCURRENT_FETCH) run();
  else fetchWaiters.push(run);
}

// React Hook：优先从 L1 缓存取图（零请求秒开），卸载/换 key 时释放 lease。
// 仅当缓存命中时返回 objectURL；未命中返回 null，调用方自行走直连渲染。
export function useCachedThumbnail(accountId, chatId, messageId) {
  const [url, setUrl] = React.useState(null);
  React.useEffect(() => {
    if (!accountId || !chatId || !messageId) {
      setUrl(null);
      return undefined;
    }
    const hit = getThumbnailObjectUrlSync(accountId, chatId, messageId);
    setUrl(hit || null);
    return () => {
      if (hit) releaseThumbnailLease(accountId, chatId, messageId);
    };
  }, [accountId, chatId, messageId]);
  return url;
}
