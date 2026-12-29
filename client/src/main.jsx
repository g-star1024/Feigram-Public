import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import {
  Bell,
  CloudDownload,
  Download,
  ExternalLink,
  FileText,
  Folder,
  GripVertical,
  Image,
  Info,
  Library,
  LogOut,
  MessageSquare,
  Moon,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  Smile,
  Sun,
  ArrowLeft,
  Check,
  Trash2,
  UserRound,
  Users,
  X,
  Gauge,
  Copy,
  LocateFixed,
  Lock,
  LockKeyhole,
  Server,
  Activity,
  UserCog,
  ShieldCheck,
  AlertTriangle,
  HardDrive,
  KeyRound,
  Power,
  Cloud,
  Clock,
  Repeat,
  ArrowRightLeft
} from "lucide-react";
import { api, appLogin, getToken, onIdleLock, setToken as saveToken } from "./api";
import { t, getLang, setLang, useLangSync } from "./i18n";
import { cachedChats, cachedMessages, cachedChatDetails, saveChats, saveMessages, saveChatDetails } from "./chatCache";
import { QueuedImage } from "./mediaQueue.jsx";
import { prefetchThumbnailBlob, releaseThumbnailLease, useCachedThumbnail } from "./thumbnailCache";
import { applyCloseConfirmation } from "./fnosHost";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/shell.css";
import "./styles/screens.css";
import "./styles/admin-design.css";

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

// R4.53：会话缓存键（与 chatCache.js 的 cacheKey 保持一致：account:peer）。
function cacheKeyOf(accountId, peerId) {
  return `${accountId}:${peerId}`;
}

/*
 * fnOS 主题引导（04-feigram-ui-upgrade.md §7）：
 * ?theme=dark|light → localStorage 手动选择 → fnOS 注入的 cookie → 系统偏好 → 亮色兜底。
 */
function resolveInitialTheme() {
  const fromQuery = new URLSearchParams(window.location.search).get("theme");
  if (fromQuery === "dark" || fromQuery === "light") return fromQuery;
  const stored = localStorage.getItem("feigrame.theme");
  if (stored === "dark" || stored === "light") return stored;
  const cookie = (document.cookie.match(/fnos_theme=(\w+)/) || [])[1];
  if (cookie === "dark" || cookie === "light") return cookie;
  if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  return "light";
}

function resolveInitialScheme() {
  const fromQuery = new URLSearchParams(window.location.search).get("scheme");
  if (fromQuery === "A" || fromQuery === "B") return fromQuery;
  const stored = localStorage.getItem("feigrame.scheme");
  if (stored === "A" || stored === "B") return stored;
  return "A";
}

/* V3.0：会话列表时间与消息流日期胶囊（今天 HH:MM / 昨天 / 周X / M月D日）。 */
/* 2.6.60（借鉴 Telegram Web A 性能措施）：Intl.DateTimeFormat 构造开销大，
   消息流每条每帧都新建实例会放大整页渲染成本——模块级复用同一 formatter。 */
const FMT_HM = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const FMT_MD = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const FMT_MDHM = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function chatDayKey(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function chatDayLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const key = chatDayKey(value);
  const todayKey = chatDayKey(now);
  const yesterdayKey = chatDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (key === todayKey) return t("今天");
  if (key === yesterdayKey) return t("昨天");
  if (now - date < 7 * 86400e3) return [t("周日"), t("周一"), t("周二"), t("周三"), t("周四"), t("周五"), t("周六")][date.getDay()];
  return FMT_MD.format(date);
}

function chatListTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const key = chatDayKey(value);
  const todayKey = chatDayKey(now);
  if (key === todayKey) return FMT_HM.format(date);
  return chatDayLabel(value);
}

function formatTime(value) {
  if (!value) return "";
  try {
    return FMT_MDHM.format(new Date(value));
  } catch {
    return "";
  }
}

function formatBytes(value) {  const size = Number(value || 0);
  if (!size) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024)));
  return `${(size / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value || 0)));
  if (!seconds) return "";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const hours = Math.floor(mins / 60);
  const restMins = mins % 60;
  if (hours) return `${hours}:${String(restMins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function downloadDisplayKey(item) {
  const mediaKey = `${item.accountId}:${item.peerId}:${item.messageId}`;
  if (item.fileName && item.size) return `${item.accountId}:${item.peerId}:${item.fileName}:${item.size}`;
  return mediaKey;
}

function mergeDownloads(items) {
  return [...items.reduce((map, item) => {
    const key = item.status === "completed" ? downloadDisplayKey(item) : `${item.accountId}:${item.peerId}:${item.messageId}`;
    const existing = map.get(key);
    if (!existing || String(item.updatedAt).localeCompare(String(existing.updatedAt)) > 0 || item.status === "completed") {
      map.set(key, item);
    }
    return map;
  }, new Map()).values()].sort((a, b) => String(b.createdAt || b.updatedAt).localeCompare(String(a.createdAt || a.updatedAt)));
}

/* R4.46：下载/缓存列表的用户可见错误文案净化。
   Go 侧任务错误是「中文说明：英文技术链」形态（如「媒体链路断流（第 1 次）→ 重建连接并以
   512 KB 分片续传：get file: get next chunk: ... context canceled」），英文链对用户是噪音。
   规则：按中文冒号切分，保留**含中文**的前缀段；首个纯英文段起全部丢弃（原始文本保留在
   title 里供悬停排查）。整条都是英文技术链时按关键词映射成中文结论。 */
const ERROR_KEYWORD_MAP = [
  [/transient failure|将自动重试|自动续传/i, t("网络波动，稍后自动重试")],
  [/connection dead|waitsession|engine (was |forcibly )?closed|context canceled/i, t("连接已中断，稍后自动重试")],
  [/connection refused|reset by peer|broken pipe|closed network connection/i, t("网络连接被重置，稍后自动重试")],
  [/timeout|timed out|deadline exceeded/i, t("网络超时，稍后自动重试")],
  [/no such host|dial tcp|no route to host|network is unreachable/i, t("无法连接 Telegram 服务器")],
  [/retry limit/i, t("连接重试次数用尽，稍后自动重试")],
  [/file_reference|FILE_REFERENCE/i, t("媒体引用已过期，将自动刷新后重试")],
  [/flood/i, t("触发 Telegram 限流，按提示等待后自动重试")]
];

function friendlyTaskError(raw, status = "") {
  if (!raw) return "";
  const text = String(raw);
  const segments = text.split("：");
  const kept = [];
  for (const seg of segments) {
    if (!/[\u4e00-\u9fff]/.test(seg)) break;
    kept.push(seg);
  }
  let label = text;
  if (kept.length) {
    label = kept.join("：").trim();
  } else {
    for (const [pattern, mapped] of ERROR_KEYWORD_MAP) {
      if (pattern.test(text)) {
        label = mapped;
        break;
      }
    }
  }
  // R4.61：终态（error）任务不会再自动重试——「稍后自动重试」是文案说谎
  // （2026-09-26 实测：下载 1.0GB/1.6GB 断流终态失败，卡片却显示「稍后自动重试」，
  // 用户无从判断要不要手动处理）。终态一律改写为明确的恢复路径。
  if (status === "error" && /稍后自动重试/.test(label)) {
    label = label.replace(/\s*稍后自动重试\s*$/, t("。已停止自动重试，点「开始」可从断点续传"));
  }
  return label;
}

function sortSilentCaches(items) {
  return [...items].sort((a, b) => {
    const orderDiff = Number(a.order || 0) - Number(b.order || 0);
    if (orderDiff) return orderDiff;
    return String(b.createdAt || b.updatedAt).localeCompare(String(a.createdAt || a.updatedAt));
  });
}

function normalizeLink(value) {
  if (value.startsWith("@")) return `https://t.me/${value.slice(1)}`;
  if (value.startsWith("t.me/")) return `https://${value}`;
  // 2.6.66：tg://resolve?domain=x&post=123 → https://t.me/x/123——统一走
  // 「应用内解析 + 消息定位」，不再把 tg:// 原样抛给系统/浏览器。
  if (value.startsWith("tg://")) {
    try {
      const parsed = new URL(value);
      const action = parsed.host || parsed.pathname.replace(/^\//, "");
      if (action === "resolve") {
        const domain = parsed.searchParams.get("domain");
        if (domain) {
          const post = parsed.searchParams.get("post");
          return post ? `https://t.me/${domain}/${post}` : `https://t.me/${domain}`;
        }
      }
    } catch { /* 非标准 tg:// 保留原值 */ }
  }
  return value;
}

/* 2.6.66：解析 t.me 链接的关键信息（应用内导航用）。
   username=公开群/频道名；privateId=t.me/c/<id> 私有群（"Channel:<id>" 形式，
   与会话列表/下载任务的 peerId 格式一致）；messageId=要定位的消息 id。 */
function telegramLinkParts(value) {
  const normalized = normalizeLink(value);
  const isTelegramLink = /^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)(\/|$)/i.test(normalized);
  let username = "";
  let privateId = "";
  let messageId = 0;
  if (isTelegramLink) {
    const privateMatch = normalized.match(/^https?:\/\/(?:www\.)?t\.me\/c\/(\d+)/i);
    if (privateMatch) {
      privateId = `Channel:${privateMatch[1]}`;
    } else {
      const usernameMatch = normalized.match(/^https?:\/\/(?:www\.)?t\.me\/([A-Za-z0-9_]{3,64})/i);
      if (usernameMatch && !["c", "joinchat", "share", "s"].includes(usernameMatch[1].toLowerCase())) {
        username = usernameMatch[1];
      }
    }
    const numeric = [...normalized.split(/[/?#]/)].reverse().find((part) => /^\d+$/.test(part));
    if (numeric) messageId = Number(numeric);
  }
  return { normalized, isTelegramLink, username, privateId, messageId };
}

function avatarUrl(accountId, peerId) {
  if (!accountId) return "";
  const path = peerId ? `/api/avatar/${accountId}/${encodeURIComponent(peerId)}` : `/api/avatar/${accountId}`;
  return `${path}?token=${encodeURIComponent(getToken())}`;
}

function Avatar({ accountId, peerId, label, size = 40 }) {
  const [failed, setFailed] = useState(false);
  const src = accountId ? avatarUrl(accountId, peerId) : "";
  // 2.6.60 修复：failed 状态此前不随 src 重置——切换账号/会话后头像 URL 变了，
  // 但旧图加载失败的 failed 仍为 true，导致永远显示首字母占位。
  useEffect(() => { setFailed(false); }, [src]);
  const initials = (label || "?").trim().slice(0, 1).toUpperCase();
  if (!accountId || failed) {
    return <span className="avatar" style={{ height: size, width: size }}>{initials || <UserRound size={18} />}</span>;
  }
  return (
    <span className="avatar avatar-image" style={{ height: size, width: size }}>
      <QueuedImage src={src} alt="" onError={() => setFailed(true)} />
    </span>
  );
}

function LinkAnchor({ href, children, onOpenLink }) {
  const normalized = normalizeLink(href);
  return (
    <a
      href={normalized}
      onClick={(event) => {
        if (!onOpenLink) return;
        event.preventDefault();
        onOpenLink(normalized);
      }}
      target="_blank"
      rel="noreferrer"
    >
      {children}<ExternalLink size={12} />
    </a>
  );
}

function renderPlainLinks(text, keyPrefix, onOpenLink) {
  const pattern = /(https?:\/\/[^\s]+|tg:\/\/[^\s]+|t\.me\/[^\s]+|@[A-Za-z0-9_]{5,32})/g;
  const parts = text.split(pattern);
  return parts.map((part, index) => {
    if (!part.match(pattern)) return <React.Fragment key={`${keyPrefix}-plain-${index}`}>{part}</React.Fragment>;
    const trailing = part.match(/[，。！？、；：,.!?;:)）】]+$/)?.[0] || "";
    const clean = trailing ? part.slice(0, -trailing.length) : part;
    return (
      <React.Fragment key={`${keyPrefix}-link-${index}`}>
        <LinkAnchor href={clean} onOpenLink={onOpenLink}>{clean}</LinkAnchor>
        {trailing}
      </React.Fragment>
    );
  });
}

function MessageText({ text, entities = [], onOpenLink }) {
  if (!text) return null;
  const links = entities
    .filter((entity) => entity.url && Number(entity.length) > 0)
    .sort((a, b) => a.offset - b.offset);
  const rendered = [];
  let cursor = 0;
  links.forEach((entity, index) => {
    const start = Number(entity.offset);
    const end = start + Number(entity.length);
    if (start < cursor || start > text.length) return;
    if (start > cursor) rendered.push(...renderPlainLinks(text.slice(cursor, start), `pre-${index}`, onOpenLink));
    const label = text.slice(start, Math.min(end, text.length));
    rendered.push(<LinkAnchor key={`entity-${index}`} href={entity.url} onOpenLink={onOpenLink}>{label}</LinkAnchor>);
    cursor = Math.min(end, text.length);
  });
  if (cursor < text.length) rendered.push(...renderPlainLinks(text.slice(cursor), "tail", onOpenLink));
  return (
    <p className="message-text">
      {rendered}
    </p>
  );
}

function mediaUrl(accountId, chatId, messageId, inline = false) {
  const params = new URLSearchParams({ token: getToken() });
  if (inline) params.set("inline", "1");
  return `/api/media/${accountId}/${encodeURIComponent(chatId)}/${messageId}?${params.toString()}`;
}

// 2.6.66：同源下载触发——<a download> 直接走浏览器下载通道，不弹新窗口
// （fnOS 的 WebView 会拦截 window.open 弹出的新页面并报错）。
function triggerDownload(url, fileName) {
  const anchor = document.createElement("a");
  anchor.href = url;
  if (fileName) anchor.download = String(fileName);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function thumbnailMediaUrl(accountId, chatId, messageId) {
  const params = new URLSearchParams({ token: getToken() });
  return `/api/media/${accountId}/${encodeURIComponent(chatId)}/${messageId}/thumbnail?${params.toString()}`;
}

/* 2.6.64：资源库瓦片真实缩略图——复用 /thumbnail 端点（Telegram 生成的媒体缩略图：
   视频取关键帧、图片取小图，仅几十 KB），渐变+图标仍在底层做加载骨架与失败兜底；
   接 L1 blob 缓存，回访资源库零请求秒开。 */
function LibTileThumb({ accountId, peerId, messageId }) {
  const cachedUrl = useCachedThumbnail(accountId, peerId, messageId);
  if (cachedUrl) return <img className="lib-thumb-img" src={cachedUrl} alt="" decoding="async" />;
  const thumbSrc = thumbnailMediaUrl(accountId, peerId, messageId);
  return <QueuedImage
    className="lib-thumb-img"
    src={thumbSrc}
    alt=""
    onLoad={() => prefetchThumbnailBlob(accountId, peerId, messageId, thumbSrc)}
  />;
}

/* 2.6.66：外部链接应用内提示——替代 window.open 跳浏览器。
   fnOS 的 WebView 拦截新窗口并报错，Telegram 官方「直接开浏览器」的策略
   在这个环境里体验很差；改为展示链接域名与完整地址 + 一键复制，由用户
   自行决定怎么处理，绝不擅自离开应用。 */
function ExternalLinkDialog({ url, onClose, onNotify }) {
  let host = "";
  try { host = new URL(url).hostname; } catch { host = ""; }
  const copyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const helper = document.createElement("textarea");
        helper.value = url;
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        helper.remove();
      }
      onNotify(t("链接已复制到剪贴板"));
      onClose();
    } catch {
      onNotify(t("复制失败，请手动选择链接文本复制"));
    }
  };
  return (
    <div className="lightbox external-link-dialog" role="dialog" aria-modal="true" aria-label={t("外部链接")} onClick={onClose}>
      <div className="external-link-card" onClick={(event) => event.stopPropagation()}>
        <span className="external-link-badge"><ExternalLink size={18} /></span>
        <h3>{t("外部链接")}</h3>
        <p>{t("该链接指向应用之外的网页，为避免被系统拦截，Feigram 不会自动跳转浏览器。")}</p>
        <code className="external-link-url">{url}</code>
        <div className="external-link-actions">
          <button type="button" className="external-link-btn" onClick={onClose}>{t("取消")}</button>
          <button type="button" className="external-link-btn primary" onClick={copyLink}><Copy size={15} />{t("复制链接")}</button>
        </div>
      </div>
    </div>
  );
}

/* 2.6.65：内置图片查看器（Lightbox）——点击会话图片在应用内全屏查看原图，
   Esc / 点击遮罩关闭，不再 window.open 跳浏览器（fnOS 会拦截新页面报错）。
   原图较大时显示加载指示；查看器是普通 <img>，不占媒体并发名额。 */
function Lightbox({ src, label = "", onClose }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const handler = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
  useEffect(() => { setLoaded(false); }, [src]);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={label || t("图片查看")} onClick={onClose}>
      <button type="button" className="lightbox-close" onClick={onClose} title={t("关闭 (Esc)")}><X size={18} /></button>
      {!loaded && <span className="lightbox-spinner" aria-hidden="true"><span className="button-spinner" /></span>}
      <img src={src} alt={label || ""} onClick={(event) => event.stopPropagation()} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
    </div>
  );
}

/* 2.6.61：图片预览优先加载缩略图（省流量、秒开；点击打开的仍是原图），
   缩略图不可用（无 thumbnail/加载失败）时回退原图——Telegram 官方客户端同款策略。
   2.6.62：接入缩略图内存 blob LRU 缓存（thumbnailCache）——缓存命中时零请求
   零解码直接渲染（不占媒体并发名额），未命中走原链路并在加载成功后回填缓存。 */
function ImageMediaPreview({ accountId, chatId, messageId, href, label = "", compact = false, onView }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const cachedUrl = useCachedThumbnail(accountId, chatId, messageId);
  return (
    <button
      type="button"
      className={cx("media-preview image-preview", compact && "compact-media")}
      onClick={(event) => { event.stopPropagation(); onView?.({ src: href, label }); }}
      title={label || t("查看图片")}
    >
      {cachedUrl ? <img src={cachedUrl} alt="" decoding="async" /> : <QueuedImage
        src={thumbFailed ? mediaUrl(accountId, chatId, messageId, true) : thumbnailMediaUrl(accountId, chatId, messageId)}
        alt=""
        onError={() => setThumbFailed(true)}
        onLoad={() => { if (!thumbFailed) prefetchThumbnailBlob(accountId, chatId, messageId, thumbnailMediaUrl(accountId, chatId, messageId)); }}
      />}
    </button>
  );
}

function FeigramVideo({ src, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return undefined;
    video.src = src;
    return undefined;
  }, [src]);
  return <video ref={ref} controls autoPlay preload="metadata" playsInline onError={onError} />;
}

function MessageMedia({ accountId, chatId, message, compact = false, onCache, task, playerMode = "browser", onViewImage }) {
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(false);
  const [localStatus, setLocalStatus] = useState("");
  const media = message.media;
  if (!media) return null;
  const previewUrl = mediaUrl(accountId, chatId, message.id, true);
  const thumbUrl = thumbnailMediaUrl(accountId, chatId, message.id);
  const downloadUrl = mediaUrl(accountId, chatId, message.id);
  const label = media.fileName || media.mimeType || t("下载媒体");
  const cacheStatus = task?.status || localStatus;
  const cacheLabel = cacheStatus === "completed" ? t("已缓存") : cacheStatus === "downloading" ? t("下载中") : cacheStatus === "queued" ? t("排队中") : cacheStatus === "cancelled" ? t("继续缓存") : t("缓存");
  if (media.kind === "image") {
    return (
      <ImageMediaPreview accountId={accountId} chatId={chatId} messageId={message.id} href={previewUrl} label={label} compact={compact} onView={onViewImage} />
    );
  }
  if (media.kind === "video") {
    const ratio = media.width && media.height ? `${media.width} / ${media.height}` : "16 / 9";
    const orientation = Number(media.height || 0) > Number(media.width || 0) ? "portrait" : "landscape";
    return (
      <div className={cx("media-preview", "video-preview", orientation, compact && "compact-media")} style={{ "--video-ratio": ratio }}>
        <div className="video-stage">
          <button
            className={cx("video-cache-button", cacheStatus === "completed" && "done", cacheStatus === "downloading" && "busy")}
            type="button"
            disabled={cacheStatus === "downloading" || cacheStatus === "queued"}
            onClick={async (event) => {
              event.stopPropagation();
              setLocalStatus("queued");
              try {
                const result = await onCache?.(message);
                setLocalStatus(result?.status || "queued");
                setFailed(false);
              } catch {
                setLocalStatus("");
              }
            }}
            title={cacheStatus === "completed" ? t("已缓存到下载目录") : t("缓存视频到下载列表")}
          >
            <Download size={14} />{cacheLabel}
          </button>
          {!active && !failed && playerMode !== "local" ? <button className="video-load-button" type="button" onClick={() => setActive(true)}>
            <QueuedImage src={thumbUrl} alt="" onError={(event) => { event.currentTarget.style.display = "none"; }} onLoad={() => prefetchThumbnailBlob(accountId, chatId, message.id, thumbUrl)} />
            <span><Play size={18} />{t("点击播放视频")}</span>
            {!!media.duration && <b>{formatDuration(media.duration)}</b>}
          </button> : null}
          {active && !failed && playerMode !== "local" ? <FeigramVideo src={previewUrl} onError={() => setFailed(true)} /> : null}
          {playerMode === "local" ? <a className="video-load-button local-player-link" href={downloadUrl}>{t("下载后用本地播放器打开")}</a> : null}
          {failed ? <div className="video-fallback">{t("当前视频编码无法直接在线播放，请先缓存后下载到本地播放。")}</div> : null}
        </div>
      </div>
    );
  }
  return <a className="media-chip" href={downloadUrl}><Download size={15} />{label}</a>;
}

function buildMessageItems(messages) {
  const items = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.groupedId && message.media) {
      const group = [message];
      while (index + 1 < messages.length && messages[index + 1].groupedId === message.groupedId && messages[index + 1].media) {
        group.push(messages[index + 1]);
        index += 1;
      }
      items.push({ type: "group", id: `group-${message.groupedId}-${message.id}`, messages: group });
    } else {
      items.push({ type: "message", id: `${message.id}-${message.date}`, message });
    }
  }
  return items;
}

/* 2.6.60（借鉴 Telegram Web A 的 Teact 记忆化）：React.memo 包裹消息气泡 +
   全部回调经 useCallback 稳定 + 下载任务经 ref 读取。此前输入框每敲一个字、
   下载进度每 3 秒轮询一次都会让整条消息流（数百个气泡 + 链接正则解析）全量重渲染。 */
const MessageBubble = React.memo(function MessageBubble({ item, accountId, chatId, showSender, showMedia, playerMode, onOpenLink, onInlineButton, onCacheMedia, onViewImage, getTask, highlighted = false, dataMids = "", lang = "" }) {
  const messages = item.type === "group" ? item.messages : [item.message];
  const first = messages[0];
  const caption = messages.find((message) => message.text) || first;
  const taskFor = (message) => {
    const task = getTask?.(accountId, chatId, message.id);
    return task && task.accountId === accountId ? task : undefined;
  };
  return (
    <article data-mids={dataMids} className={cx("message-row", first.outgoing && "mine", highlighted && "jump-highlight")}>
      {showSender && !first.outgoing && <Avatar accountId={accountId} peerId={first.sender?.id} label={first.sender?.title || first.senderId} size={34} />}
      <div className={cx("bubble", first.outgoing && "mine", item.type === "group" && "media-group-bubble")}>
        {showSender && !first.outgoing && <div className="sender-line">{first.sender?.title || first.senderId}<span>{first.sender?.username ? `@${first.sender.username}` : first.senderId}</span></div>}
        {caption.text && <MessageText text={caption.text} entities={caption.entities} onOpenLink={onOpenLink} />}
        {showMedia && item.type === "group" ? <div className={cx("media-grid", messages.length > 1 && "multi")}>
          {messages.map((message) => <MessageMedia key={message.id} accountId={accountId} chatId={chatId} message={message} compact onCache={onCacheMedia} task={taskFor(message)} playerMode={playerMode} onViewImage={onViewImage} />)}
        </div> : showMedia && <MessageMedia accountId={accountId} chatId={chatId} message={first} onCache={onCacheMedia} task={taskFor(first)} playerMode={playerMode} onViewImage={onViewImage} />}
        {!!caption.buttons?.length && <div className="inline-buttons">
          {caption.buttons.map((row, rowIndex) => <div className="inline-button-row" key={`${caption.id}-row-${rowIndex}`}>
            {row.map((button, buttonIndex) => <button type="button" key={`${button.text}-${buttonIndex}`} onClick={() => onInlineButton(caption, button)} disabled={button.type === "unsupported"}>
              {button.text || t("按钮")}
            </button>)}
          </div>)}
        </div>}
        <time>{formatTime(messages[messages.length - 1].date)}</time>
      </div>
    </article>
  );
});

function useSocket(token, disabled = false) {
  const socket = useMemo(() => (token && !disabled) ? io("/", { auth: { token } }) : null, [token, disabled]);
  // 离开锁定/切换 token 时主动断开旧连接，避免旧会话继续收发消息
  useEffect(() => () => { socket?.disconnect(); }, [socket]);
  return socket;
}

function AuthGate({ onReady }) {
  const [mode, setMode] = useState("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/bootstrap/status")
      .then((state) => setMode(state.required ? "bootstrap" : "login"))
      .catch(() => setMode("login"));
  }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const endpoint = mode === "bootstrap" ? "/api/bootstrap" : "/api/login";
      const result = mode === "bootstrap"
        ? await api(endpoint, { method: "POST", body: JSON.stringify({ username, password }) })
        : await appLogin({ username, password });
      saveToken(result.token);
      onReady(result.token, result.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (mode === "checking") return <main className="auth-page"><div className="auth-panel">{t("加载中")}</div></main>;

  return (
    <main className="auth-page">
      <form className="auth-panel" onSubmit={submit}>
        <div className="brand-row">
          <div className="brand-mark"><MessageSquare size={24} /></div>
          <div>
            <h1>Feigram</h1>
            <p>{mode === "bootstrap" ? t("创建第一个管理员") : t("公开版登录")}</p>
          </div>
        </div>
        <label><span>{t("Feigram 账户")}</span><input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></label>
        <label><span>{t("密码")}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete="current-password" required /></label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}><Shield size={18} />{busy ? t("处理中") : mode === "bootstrap" ? t("创建管理员") : t("登录")}</button>
      </form>
    </main>
  );
}

// 2.6.79：离开后锁定——仅真实用户交互推进活动时间；后台轮询不续期。
// 客户端计时即时锁屏，服务端按 jti 独立校验，双端一致防绕过。
function useIdleLock({ enabled, minutes, locked, onLock }) {
  const lastActiveRef = useRef(Date.now());
  const dirtyRef = useRef(false);
  const onLockRef = useRef(onLock);
  onLockRef.current = onLock;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  useEffect(() => {
    if (!enabled || locked) return;
    lastActiveRef.current = Date.now();
    dirtyRef.current = false;
    const events = ["pointerdown", "keydown", "touchstart", "wheel"];
    const mark = () => {
      if (lockedRef.current) return;
      lastActiveRef.current = Date.now();
      dirtyRef.current = true;
    };
    for (const event of events) window.addEventListener(event, mark, { passive: true, capture: true });
    const check = setInterval(() => {
      if (lockedRef.current) return;
      const limit = Math.max(1, Number(minutes) || 15) * 60 * 1000;
      if (Date.now() - lastActiveRef.current >= limit) {
        dirtyRef.current = false;
        onLockRef.current();
      }
    }, 1000);
    const heartbeat = setInterval(() => {
      if (lockedRef.current || !dirtyRef.current) return;
      dirtyRef.current = false;
      api("/api/activity", { method: "POST", body: "{}" }).catch((err) => {
        if (err?.code === "IDLE_LOCKED") onLockRef.current();
        else dirtyRef.current = true;
      });
    }, 10000);
    return () => {
      for (const event of events) window.removeEventListener(event, mark, { capture: true });
      clearInterval(check);
      clearInterval(heartbeat);
    };
  }, [enabled, minutes, locked]);
}

function IdleLockGate({ minutes, defaultUsername, onUnlocked }) {
  const [username, setUsername] = useState(defaultUsername || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await appLogin({ username: username.trim(), password });
      onUnlocked(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="idle-lock-gate" role="dialog" aria-modal="true" aria-label={t("Feigram 已锁定")}>
      <form className="auth-panel idle-lock-panel" onSubmit={submit}>
        <div className="brand-row">
          <div className="brand-mark"><Lock size={24} /></div>
          <div>
            <h1>Feigram</h1>
            <p>{t("Feigram 已锁定")}</p>
          </div>
        </div>
        <p className="idle-lock-note">{t("离开超过 {p0} 分钟已自动锁定，请输入 Feigram 账户密码继续访问", { p0: minutes })}</p>
        <label><span>{t("Feigram 账户")}</span><input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></label>
        <label><span>{t("密码")}</span><input type="password" autoFocus={!username} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy || !username.trim() || !password}><Shield size={18} />{busy ? t("解锁中…") : t("解锁并继续")}</button>
      </form>
    </div>
  );
}

function AccountLogin({ socket, onDone, legalNotice, compact }) {
  const [open, setOpen] = useState(false);
  // R2.6.77：登录双模式——"code" 验证码（原有三步）| "qr" 扫码（对齐 Telegram Web 官方 QR 流程）
  const [mode, setMode] = useState("code");
  const [step, setStep] = useState("phone");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [loginId, setLoginId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // R2.6.77：扫码登录状态机（starting / waiting-scan / password-needed / authorized / error）
  const [qr, setQr] = useState(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrPassword, setQrPassword] = useState("");
  const [nowTick, setNowTick] = useState(Date.now());

  function call(event, payload, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!socket?.connected) {
        reject(new Error(t("实时连接未建立，请刷新页面后重试")));
        return;
      }
      socket.timeout(timeoutMs).emit(event, payload, (err, reply) => {
        if (err) {
          reject(new Error(t("请求超时，请检查 Telegram API 配置、网络或稍后重试")));
          return;
        }
        reply?.ok ? resolve(reply.data) : reject(new Error(reply?.error || t("操作失败")));
      });
    });
  }

  // 放弃进行中的扫码流程（Go 侧清理登录状态与半授权 session）
  function cancelQr(current = qr) {
    if (current?.loginId && !current.done) call("login:qr-cancel", { loginId: current.loginId }).catch(() => {});
  }

  function resetDialogState() {
    setStep("phone");
    setLoginId("");
    setError("");
    setBusy(false);
    setQr(null);
    setQrPassword("");
    setQrBusy(false);
  }

  function closeDialog() {
    setOpen(false);
    cancelQr();
    resetDialogState();
  }

  async function start(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await call("login:start", { phoneNumber });
      setLoginId(data.loginId);
      setStep("code");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await call("login:code", { loginId, code });
      if (data.passwordRequired) setStep("password");
      else {
        setOpen(false);
        resetDialogState();
        onDone(data.account);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await call("login:password", { loginId, password });
      setOpen(false);
      resetDialogState();
      onDone(data.account);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // R2.6.77：发起扫码登录（Node 生成新 accountId，Go 侧 exportLoginToken 出二维码）
  async function startQr() {
    setQrBusy(true);
    setError("");
    try {
      const data = await call("login:qr-start", {}, 45000);
      setQr(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setQrBusy(false);
    }
  }

  // 模式切换：离开扫码模式时静默取消 Go 侧流程；进入扫码模式自动生成二维码
  function switchMode(next) {
    if (next === mode) return;
    if (mode === "qr") cancelQr();
    resetDialogState();
    setMode(next);
    if (next === "qr") startQr();
  }

  // 扫码状态轮询：waiting-scan →（扫码确认）→ password-needed / authorized
  // R2.6.78：改为自持循环——无变化/瞬时错误都继续重试，只有 done / 密码阶段 / 流程过期 / 关闭弹窗才停止。
  // 修复：旧实现依赖 qr?.status 触发 effect，状态无变化时轮询只跑一次，扫码慢于单次轮询窗口就会出现
  // 「Telegram 侧已确认授权、页面却无反应」，随后取消/重新生成还会把已授权会话丢弃。
  useEffect(() => {
    if (!open || mode !== "qr" || !qr?.loginId || qr.done || qr.status === "error" || qr.status === "password-needed") return undefined;
    let cancelled = false;
    let timer = 0;
    async function poll() {
      if (cancelled) return;
      try {
        const result = await call("login:qr-status", { loginId: qr.loginId }, 50000);
        if (cancelled) return;
        setQr((current) => current?.loginId === result.loginId ? { ...current, pollError: "", ...result } : current);
        if (result.done && result.account) {
          setOpen(false);
          setQr(null);
          onDone(result.account);
          return;
        }
      } catch (err) {
        if (cancelled) return;
        if (/过期|不存在|expired/i.test(err.message)) {
          // 流程已被取消或服务端重启丢失：转入异常态，展示「重新生成二维码」
          setQr((current) => current?.loginId ? { ...current, status: "error", error: err.message } : current);
          return;
        }
        setQr((current) => current?.loginId ? { ...current, pollError: err.message } : current);
      }
      if (!cancelled) timer = window.setTimeout(poll, 1500);
    }
    timer = window.setTimeout(poll, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, mode, qr?.loginId, qr?.status, qr?.done]);

  // 二维码有效期倒计时（到期由 Go 侧自动刷新 token，前端仅展示）
  useEffect(() => {
    if (!open || mode !== "qr") return undefined;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, mode]);

  // 扫码登录的两步验证密码提交（Go 侧 SRP 校验，密码错误可重试）
  async function submitQrPassword(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await call("login:qr-password", { loginId: qr.loginId, password: qrPassword }, 100000);
      if (data.done && data.account) {
        setOpen(false);
        resetDialogState();
        onDone(data.account);
        return;
      }
      setQr((current) => current ? { ...current, status: data.status || "password-needed", error: data.error || "" } : current);
      if (data.error) setError(data.error);
      else setError("");
      setQrPassword("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return compact
    // V1.1：管理后台卡片头里的紧凑入口（对齐预览「扫码添加」ghost 按钮）
    ? <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={() => setOpen(true)} title={t("添加 Telegram 账号")}><Plus size={14} />{t("扫码添加")}</button>
    : <button className="secondary action-button" onClick={() => setOpen(true)} title={t("添加 Telegram 账号")}><Plus size={18} />{t("添加 Telegram 账号")}</button>;

  const qrExpiresIn = qr?.expires ? Math.max(0, Math.ceil((Date.parse(qr.expires) - nowTick) / 1000)) : null;
  const qrWaiting = qr && !qr.done && qr.status !== "error" && qr.status !== "password-needed" && qr.qrImage;

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <button className="close" onClick={closeDialog} title={t("关闭")}><X size={18} /></button>
        <h2>{t("登录 Telegram")}</h2>
        {legalNotice ? <p className="legal-notice">{legalNotice}</p> : null}
        {/* R2.6.77：双模式切换（对齐 Telegram Web：验证码 / 扫码并列） */}
        <div className="login-mode-tabs" role="tablist" aria-label={t("登录方式")}>
          <button type="button" role="tab" aria-selected={mode === "code"} className={cx("login-tab", mode === "code" && "on")} onClick={() => switchMode("code")}>{t("验证码登录")}</button>
          <button type="button" role="tab" aria-selected={mode === "qr"} className={cx("login-tab", mode === "qr" && "on")} onClick={() => switchMode("qr")}>{t("扫码登录")}</button>
        </div>
        {mode === "code" && <>
          {step === "phone" && <form onSubmit={start} className="stack">
            <label><span>{t("手机号")}</span><input autoComplete="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="+86..." required /></label>
            <button className="primary" disabled={busy}><Send size={18} />{busy ? t("发送中") : t("发送验证码")}</button>
          </form>}
          {step === "code" && <form onSubmit={submitCode} className="stack">
            <label><span>{t("验证码")}</span><input autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /></label>
            <button className="primary" disabled={busy}><Send size={18} />{busy ? t("验证中") : t("完成登录")}</button>
          </form>}
          {step === "password" && <form onSubmit={submitPassword} className="stack">
            <label><span>{t("两步验证密码")}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
            <button className="primary" disabled={busy}><Shield size={18} />{busy ? t("验证中") : t("验证密码")}</button>
          </form>}
        </>}
        {mode === "qr" && <div className="stack">
          {qr?.status === "password-needed" && <form onSubmit={submitQrPassword} className="stack">
            <p className="qr-scanned-line"><span className="pulse-dot" aria-hidden="true" />{t("已扫码确认，该账号开启了两步验证")}</p>
            <label><span>{t("两步验证密码")}</span><input type="password" value={qrPassword} onChange={(e) => setQrPassword(e.target.value)} autoComplete="current-password" required /></label>
            <button className="primary" disabled={busy}><Shield size={18} />{busy ? t("验证中") : t("验证密码")}</button>
            <button type="button" className="link-button" onClick={() => switchMode("code")}>{t("扫不了码？改用验证码登录")}</button>
          </form>}
          {qrWaiting && <>
            <div className="login-qr"><img src={qr.qrImage} alt={t("Telegram 登录二维码")} /></div>
            <p className="qr-hint">{t("打开 Telegram App：设置 → 设备 → 链接桌面设备，扫描二维码并点击「确认」")}</p>
            {qrExpiresIn != null && <p className="qr-expire">{t("二维码 {p0} 秒后自动刷新", { p0: qrExpiresIn })}</p>}
            {qr?.pollError ? <p className="qr-hint">{qr.pollError}</p> : null}
            <button type="button" className="link-button" onClick={() => switchMode("code")}>{t("扫不了码？改用验证码登录")}</button>
          </>}
          {(!qr || qrBusy || qr?.status === "starting") && !qr?.status?.startsWith("password") && <p className="qr-hint">{t("正在生成二维码…")}</p>}
          {qr?.status === "error" && <>
            <p className="error">{qr.error || t("二维码登录异常")}</p>
            <button type="button" className="secondary action-button" onClick={startQr}><RefreshCw size={16} />{t("重新生成二维码")}</button>
            <button type="button" className="link-button" onClick={() => switchMode("code")}>{t("扫不了码？改用验证码登录")}</button>
          </>}
          {!qrWaiting && qr?.error && qr.status !== "error" && qr.status !== "password-needed" && <p className="error">{qr.error}</p>}
          {!qr && error && <>
            <button type="button" className="secondary action-button" onClick={startQr}><RefreshCw size={16} />{t("重新生成二维码")}</button>
            <button type="button" className="link-button" onClick={() => switchMode("code")}>{t("扫不了码？改用验证码登录")}</button>
          </>}
          {qr?.done && <p className="qr-hint">{t("登录成功，正在同步账号…")}</p>}
        </div>}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

// 头像渐变色调：按用户名散列稳定取色（对齐预览 .av a1-a8 的八种渐变）。
function avatarTone(seed) {
  const text = String(seed || "u");
  let sum = 7;
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) % 9973;
  return sum % 8;
}

// 代理来源的中文展示文案（对应 server/src/proxyConfig.js 的 describeProxySource，
// 也对应 Go 侧 /api/state 的 proxy.source）。UI 文案放前端，服务端只回结构化取值。
function proxySourceLabel(source) {  const value = String(source || "");
  if (value === "settings") return t("应用内设置");
  if (value === "invalid") return t("配置无效");
  if (value.startsWith("env:")) return t("环境变量 {p0}", { p0: value.slice(4) });
  return t("未启用（直连）");
}

/* ============================================================
   管理后台 V1.1（页面化）：与「Feigram-管理后台重构预览-V1.1.html」同一设计。
   五个子页：账号管理 / 外观 / 隐私与安全 / 服务端设置 / 运行诊断。
   原 AdminPanel 弹层的全部能力（Feigram 账户 CRUD、服务端设置表单、
   完整诊断与日志、Go 原生账号管理）平移进本组件，接口调用保持不变。
   ============================================================ */
function AdminPage({ canAdmin, accounts, accountId, onSwitchAccount, onLogoutAccount, onAccountsChanged, onSettingsChanged, socket, theme, onToggleTheme, scheme, onSchemeChange, appSettings, onUpdateSetting, onOpenAnnouncements, unreadAnnouncement, notificationPermission, onRequestNotificationPermission, about }) {
  const [page, setPage] = useState("accounts");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  /* ---- Feigram 账户 ---- */
  const [users, setUsers] = useState([]);
  const [newUser, setNewUser] = useState({ username: "", password: "", displayName: "", role: "user" });
  const [userBusy, setUserBusy] = useState(false);
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [passwordTarget, setPasswordTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  /* ---- 服务端设置 ---- */
  const [settings, setSettings] = useState({
    publicBaseUrl: "",
    telegramApiId: "",
    telegramApiHash: "",
    telegramLegalNotice: "",
    cacheBaseDir: "",
    imageCacheDir: "",
    videoCacheDir: "",
    fileCacheDir: "",
    cacheRetentionDays: "30",
    notificationEnabled: true,
    notificationPreview: true,
    privacyOpenTelegramLinksInApp: true,
    privacyMediaPreview: true,
    messageShowSender: true,
    foldersEnabled: true,
    foldersShowArchived: false,
    foldersAutoSelectFirst: true,
    windowCloseConfirm: false,
    playerMode: "browser",
    downloaderEngine: "go-sidecar",
    downloaderSidecarUrl: "http://127.0.0.1:3090",
    proxyUrl: "",
    idleLockEnabled: false,
    idleLockMinutes: "15"
  });
  const [apiIdPlaceholder, setApiIdPlaceholder] = useState("");
  const [hashPlaceholder, setHashPlaceholder] = useState("");
  const [legalNotice, setLegalNotice] = useState("");
  const [credSet, setCredSet] = useState(false);

  /* ---- 诊断与 Go 原生账号 ---- */
  const [diagnostics, setDiagnostics] = useState(null);
  const [downloaderState, setDownloaderState] = useState(null);
  const [nativeAccounts, setNativeAccounts] = useState([]);
  const [nativeQr, setNativeQr] = useState(null);
  const [cacheSpeedTest, setCacheSpeedTest] = useState(null);
  const [cacheSpeedTesting, setCacheSpeedTesting] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [clearingLog, setClearingLog] = useState(null);

  /* 服务端设置回填：首屏加载与「重置」共用同一份逻辑，保证重置后与服务器一致。 */
  function applyServerSettings(nextSettings) {
    setSettings({
      publicBaseUrl: nextSettings.publicBaseUrl || "",
      telegramApiId: "",
      telegramApiHash: "",
      telegramLegalNotice: nextSettings.telegramLegalNotice || "",
      cacheBaseDir: nextSettings.cacheBaseDir || "",
      imageCacheDir: nextSettings.imageCacheDir || "",
      videoCacheDir: nextSettings.videoCacheDir || "",
      fileCacheDir: nextSettings.fileCacheDir || "",
      cacheRetentionDays: nextSettings.cacheRetentionDays || "30",
      notificationEnabled: nextSettings.notificationEnabled !== false,
      notificationPreview: nextSettings.notificationPreview !== false,
      privacyOpenTelegramLinksInApp: nextSettings.privacyOpenTelegramLinksInApp !== false,
      privacyMediaPreview: nextSettings.privacyMediaPreview !== false,
      messageShowSender: nextSettings.messageShowSender !== false,
      foldersEnabled: nextSettings.foldersEnabled !== false,
      foldersShowArchived: Boolean(nextSettings.foldersShowArchived),
      foldersAutoSelectFirst: nextSettings.foldersAutoSelectFirst !== false,
      windowCloseConfirm: Boolean(nextSettings.windowCloseConfirm),
      playerMode: nextSettings.playerMode || "browser",
      downloaderEngine: nextSettings.downloaderEngine || "go-sidecar",
      downloaderSidecarUrl: nextSettings.downloaderSidecarUrl || "http://127.0.0.1:3090",
      proxyUrl: nextSettings.proxyUrl || "",
      idleLockEnabled: Boolean(nextSettings.idleLockEnabled),
      idleLockMinutes: nextSettings.idleLockMinutes || "15"
    });
    setCredSet(Boolean(nextSettings.telegramApiIdSet && nextSettings.telegramApiIdSet !== "false"));
    setApiIdPlaceholder(nextSettings.telegramApiIdSet ? t("已保存，留空则不修改") : t("请输入 Telegram API ID"));
    setHashPlaceholder(nextSettings.telegramApiHashSet ? t("已保存，留空则不修改") : t("请输入 Telegram API Hash"));
  }

  /* 首屏：公共设置（含法律提示，非管理员也可读）+ 管理员数据 */
  useEffect(() => {
    let alive = true;
    (async () => {
      const pub = await api("/api/settings").catch(() => ({}));
      if (!alive) return;
      setLegalNotice(pub.telegramLegalNotice || "");
      if (!canAdmin) return;
      const nextUsers = await api("/api/admin/users").catch((err) => { if (alive) setError(err.message); return []; });
      if (!alive) return;
      setUsers(nextUsers);
      const nextSettings = await api("/api/settings").catch(() => ({}));
      if (!alive) return;
      applyServerSettings(nextSettings);
      setNativeAccounts(await api("/api/admin/native-accounts").catch(() => []));
      // Go 侧 /api/state 里的 proxy 字段是「代理是否真的生效」的权威来源，用于回显生效状态。
      setDownloaderState(await api("/api/admin/downloader").catch(() => null));
    })();
    return () => { alive = false; };
  }, [canAdmin]);

  /* 「重置」：放弃本地未保存的修改，重新从服务器拉取设置。 */
  async function resetSettings() {
    const next = await api("/api/settings").catch(() => null);
    if (next) applyServerSettings(next);
    setSaved("");
    setError("");
  }

  async function loadDiagnostics() {
    setError("");
    setDiagBusy(true);
    try {
      setDiagnostics(await api("/api/admin/diagnostics").catch((err) => {
        setError(err.message);
        return null;
      }));
      setDownloaderState(await api("/api/admin/downloader").catch(() => null));
      setNativeAccounts(await api("/api/admin/native-accounts").catch(() => []));
    } finally {
      setDiagBusy(false);
    }
  }

  /* 诊断页懒加载：第一次切到「运行诊断」时拉取 */
  useEffect(() => {
    if (page === "diag" && canAdmin && !diagnostics) loadDiagnostics();
  }, [page, canAdmin]);

  /* ---- Feigram 账户 CRUD ---- */
  async function createUser(event) {
    event.preventDefault();
    setError("");
    try {
      await api("/api/admin/users", { method: "POST", body: JSON.stringify(newUser) });
      setNewUser({ username: "", password: "", displayName: "", role: "user" });
      setAddUserOpen(false);
      const nextUsers = await api("/api/admin/users").catch(() => users);
      setUsers(nextUsers);
    } catch (err) {
      setError(err.message);
    }
  }

  async function updateUser(user, patch) {
    setError("");
    try {
      await api(`/api/admin/users/${user.id}`, { method: "PUT", body: JSON.stringify({ ...user, ...patch }) });
      const nextUsers = await api("/api/admin/users").catch(() => users);
      setUsers(nextUsers);
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteUser() {
    if (!deleteTarget || userBusy) return;
    setUserBusy(true);
    setError("");
    try {
      await api(`/api/admin/users/${deleteTarget.id}`, { method: "DELETE" });
      setDeleteTarget(null);
      setUsers(await api("/api/admin/users").catch(() => users));
    } catch (err) {
      setError(err.message);
      setDeleteTarget(null);
    } finally {
      setUserBusy(false);
    }
  }

  async function submitNewPassword(event) {
    event.preventDefault();
    if (!passwordTarget || userBusy) return;
    setError("");
    if (newPassword.length < 8) {
      setError(t("密码至少需要 8 位"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t("两次输入的密码不一致"));
      return;
    }
    setUserBusy(true);
    try {
      await api(`/api/admin/users/${passwordTarget.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...passwordTarget, password: newPassword })
      });
      setPasswordTarget(null);
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(err.message);
    } finally {
      setUserBusy(false);
    }
  }

  /* ---- 服务端设置 ---- */
  async function saveSettings(event) {
    event.preventDefault();
    setSaved("");
    setError("");
    try {
      const payload = { ...settings };
      if (!payload.telegramApiId) delete payload.telegramApiId;
      if (!payload.telegramApiHash) delete payload.telegramApiHash;
      await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
      setSaved(t("已保存"));
      onSettingsChanged?.();
    } catch (err) {
      setError(err.message);
    }
  }

  /* ---- Go 原生账号与诊断 ---- */
  async function checkNativeAccount(accountIdToCheck) {
    setError("");
    const result = await api(`/api/admin/native-accounts/${accountIdToCheck}/health`, { method: "POST" }).catch((err) => {
      setError(err.message);
      return null;
    });
    if (result) {
      setNativeAccounts((items) => items.map((item) => item.accountId === result.accountId ? result : item));
      setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
    }
  }

  async function reloginNativeAccount(item) {
    setError("");
    const phone = prompt(t("输入用于 Go 原生 MTProto 登录的手机号"), item.phone || "");
    if (!phone) return;
    try {
      const started = await api(`/api/admin/native-accounts/${item.accountId}/login/start`, {
        method: "POST",
        body: JSON.stringify({ phone })
      });
      const loginId = started.loginId;
      if (started.done) {
        setNativeAccounts((items) => items.map((entry) => entry.accountId === started.account.accountId ? started.account : entry));
        setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
        return;
      }
      const code = prompt(t("输入 Telegram 验证码"));
      if (!code) return;
      const coded = await api(`/api/admin/native-accounts/${item.accountId}/login/code`, {
        method: "POST",
        body: JSON.stringify({ loginId, code })
      });
      let result = coded;
      if (coded.passwordRequired) {
        const password = prompt(t("该账号启用了两步验证，请输入 Telegram 云密码"));
        if (!password) return;
        result = await api(`/api/admin/native-accounts/${item.accountId}/login/password`, {
          method: "POST",
          body: JSON.stringify({ loginId, password })
        });
      }
      if (result.account) {
        setNativeAccounts((items) => items.map((entry) => entry.accountId === result.account.accountId ? result.account : entry));
      }
      setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
    } catch (err) {
      setError(err.message);
    }
  }

  // M2.4：路径 A —— 一键把 GramJS session 迁移到 Go 原生 MTProto。
  // 迁移失败（含 Go 侧健康检查未通过）自动降级「路径 B」，走 reloginNativeAccount 重新登录。
  async function migrateAccountToGo(account) {
    setError("");
    try {
      await api(`/api/admin/native-accounts/${account.id}/migrate`, { method: "POST", body: JSON.stringify({}) });
      setNativeAccounts(await api("/api/admin/native-accounts").catch(() => nativeAccounts));
      setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
      await onAccountsChanged?.();
    } catch (err) {
      setError(t("迁移失败：{p0}", { p0: err.message }));
      if (err.needsRelogin) {
        await reloginNativeAccount({
          accountId: account.id,
          phone: account.phoneNumber,
          displayName: account.displayName || account.label
        });
      }
    }
  }

  // 清理诊断页的残留 Go 记录（无对应应用内账号的孤儿记录）。
  async function deleteOrphanNative(item) {
    setError("");
    try {
      await api(`/api/admin/native-accounts/${item.accountId}`, { method: "DELETE" });
      setNativeAccounts((items) => items.filter((entry) => entry.accountId !== item.accountId));
      setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
    } catch (err) {
      setError(t("清理失败：{p0}", { p0: err.message }));
    }
  }

  async function startNativeQrLogin(item) {
    setError("");
    try {
      const started = await api(`/api/admin/native-accounts/${item.accountId}/login/qr-start`, { method: "POST", body: JSON.stringify({}) });
      // R4.23：把 phone/displayName 一并记入面板状态，供「改用验证码登录」兜底入口直接复用。
      setNativeQr({
        ...started,
        accountId: item.accountId,
        title: item.displayName || item.phone || item.accountId,
        phone: item.phone || "",
        displayName: item.displayName || ""
      });
    } catch (err) {
      setError(err.message);
    }
  }

  // R4.23：扫码面板内的验证码兜底入口——关闭扫码面板，转走验证码登录流程。
  function fallbackToCodeLogin() {
    const item = {
      accountId: nativeQr?.accountId,
      phone: nativeQr?.phone || "",
      displayName: nativeQr?.displayName || nativeQr?.title || ""
    };
    setNativeQr(null);
    reloginNativeAccount(item);
  }

  useEffect(() => {
    if (!nativeQr?.loginId || nativeQr.done || nativeQr.status === "error") return undefined;
    let cancelled = false;
    let timer = null;
    const poll = async () => {
      try {
        const result = await api(`/api/admin/native-accounts/${nativeQr.accountId}/login/qr-status`, {
          method: "POST",
          body: JSON.stringify({ loginId: nativeQr.loginId })
        });
        if (cancelled) return;
        setNativeQr((current) => current?.loginId === result.loginId ? { ...current, ...result } : current);
        if (result.account) {
          setNativeAccounts((items) => items.map((entry) => entry.accountId === result.account.accountId ? result.account : entry));
          setDownloaderState(await api("/api/admin/downloader").catch(() => downloaderState));
        }
      } catch (err) {
        if (!cancelled) setNativeQr((current) => current ? { ...current, status: "waiting-scan", error: t("Telegram 连接波动，正在自动重试") } : current);
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 4000);
      }
    };
    timer = window.setTimeout(poll, 1200);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [nativeQr?.loginId, nativeQr?.accountId, nativeQr?.done, nativeQr?.status]);

  async function saveDownloaderConfig(patch) {
    setError("");
    const result = await api("/api/admin/downloader/config", {
      method: "PUT",
      body: JSON.stringify(patch)
    }).catch((err) => {
      setError(err.message);
      return null;
    });
    if (result) setDownloaderState(result);
  }

  async function checkUpdates() {
    setError("");
    setUpdateInfo(await api("/api/admin/update-check").catch((err) => {
      setError(err.message);
      return null;
    }));
  }

  async function runCacheSpeedTest(forceProbe = false) {
    setError("");
    setCacheSpeedTesting(true);
    setCacheSpeedTest(await api("/api/admin/cache-speed-diagnostics", {
      method: "POST",
      body: JSON.stringify({ sampleBytes: 1024 * 1024, forceProbe })
    }).catch((err) => {
      setError(err.message);
      return null;
    }));
    setCacheSpeedTesting(false);
  }

  // R4.5 · 清空日志：截断指定目标的日志文件，二次确认在前端完成，截断后刷新诊断。
  async function clearLogs(target) {
    const label = target === "downloader" ? t("Go 下载服务日志") : t("Node 服务日志");
    if (!window.confirm(t("确定清空{p0}？该操作不可撤销，仅截断日志文件，不影响运行中的进程。", { p0: label }))) return;
    setClearingLog(target);
    try {
      await api("/api/admin/diagnostics/logs/clear", { method: "POST", body: JSON.stringify({ target }) });
      await loadDiagnostics();
    } catch (err) {
      setError(err.message);
    } finally {
      setClearingLog(null);
    }
  }

  const diagDownloaderOk = Boolean(downloaderState?.ok || diagnostics?.downloader?.ok);
  const diagEngine = diagDownloaderOk
    ? t("运行中{p0}", { p0: downloaderState?.version ? ` v${downloaderState.version}` : "" })
    : downloaderState?.error || t("未连接");

  const Toggle = ({ on, onChange, label }) => (
    <span
      className={cx("ap-switch", on && "on")}
      role="switch"
      aria-checked={on}
      aria-label={label}
      tabIndex={0}
      onClick={onChange}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onChange(); } }}
    />
  );

  /* Esc 自顶向下关闭管理弹窗（对齐预览交互） */
  useEffect(() => {
    if (!addUserOpen && !deleteTarget && !passwordTarget) return undefined;
    const handler = (event) => {
      if (event.key !== "Escape") return;
      if (passwordTarget) { setPasswordTarget(null); setNewPassword(""); setConfirmPassword(""); }
      else if (deleteTarget) setDeleteTarget(null);
      else setAddUserOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [addUserOpen, deleteTarget, passwordTarget]);
  const Seg = ({ value, options, onChange, label }) => (
    <span className="ap-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={cx(value === option.value && "on")} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </span>
  );

  return (
    <div className="admin-view ap-root">
      <header className="dl-head">
        <div className="dl-head-t">
          <h2>{t("管理后台")}</h2>
          <p>{t("Feigram 账户、外观、隐私与安全、服务端配置与运行诊断")}</p>
        </div>
        <div className="dl-head-actions">
          <button type="button" className={cx("ap-btn ap-btn--ghost", unreadAnnouncement && "ap-btn--notice")} onClick={onOpenAnnouncements} title={t("通知与公告")}><Bell size={14} />{t("公告")}{unreadAnnouncement ? t(" · 有新公告") : ""}</button>
        </div>
      </header>

      {/* 子页导航 */}
      <nav className="ap-subnav" role="tablist" aria-label={t("管理后台子页")}>
        <button role="tab" aria-selected={page === "accounts"} className={cx(page === "accounts" && "on")} onClick={() => setPage("accounts")}>
          <Users size={16} />{t("账号管理")}<span className="n">{canAdmin ? users.length : accounts.length}</span>
        </button>
        <button role="tab" aria-selected={page === "appearance"} className={cx(page === "appearance" && "on")} onClick={() => setPage("appearance")}>
          <Palette size={16} />{t("外观")}
        </button>
        <button role="tab" aria-selected={page === "privacy"} className={cx(page === "privacy" && "on")} onClick={() => setPage("privacy")}>
          <Shield size={16} />{t("隐私与安全")}
        </button>
        <button role="tab" aria-selected={page === "about"} className={cx(page === "about" && "on")} onClick={() => setPage("about")}>
          <FileText size={16} />{t("关于我们")}
        </button>
        {canAdmin && <button role="tab" aria-selected={page === "server"} className={cx(page === "server" && "on")} onClick={() => setPage("server")}>
          <Server size={16} />{t("服务端设置")}
        </button>}
        {canAdmin && <button role="tab" aria-selected={page === "diag"} className={cx(page === "diag" && "on")} onClick={() => setPage("diag")}>
          <Gauge size={16} />{t("运行诊断")}
        </button>}
        <span className="spacer" />
        <span className="ap-subnav-hint"><ShieldCheck size={13} />{t("设置即时保存 · 敏感操作二次确认")}</span>
      </nav>

      {error && <p className="ap-error" role="alert"><AlertTriangle size={15} />{error}</p>}

      {/* ========== 页面一：账号管理 ========== */}
      {page === "accounts" && <div className="ap-grid ap-grid--accounts">
        {canAdmin && <section className="ap-card">
          <div className="ap-card-head">
            <Users size={17} />
            <b className="ap-card-name">{t("Feigram 账户")}</b>
            <span className="ap-head-sub">{users.length}{t(" 个账户")} · {users.filter((item) => !item.disabled).length}{t(" 个正常")}</span>
            <span className="ap-card-acts">
              <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" onClick={() => setAddUserOpen(true)}><Plus size={14} />{t("添加账户")}</button>
            </span>
          </div>
          <div className="ap-card-body">
            {users.map((user) => {
              const superAdmin = Boolean(user.superAdmin || user.role === "admin");
              return <div className={cx("ap-user-row", user.disabled && "is-off")} key={user.id}>
                <div className={cx("ap-av", `ap-av--${avatarTone(user.username || user.id)}`)}>{(user.displayName || user.username || "U").slice(0, 1).toUpperCase()}</div>
                <div className="ap-user-c">
                  <div className="ap-user-l1">
                    <b>{user.displayName || user.username}</b>
                    {superAdmin
                      ? <span className="ap-role-badge super"><ShieldCheck size={11} />{t("超级管理员")}</span>
                      : <span className="ap-role-badge member">{t("成员")}</span>}
                    <span className={cx("ap-state-badge", user.disabled ? "off" : "ok")}>{user.disabled ? t("已禁用") : t("正常")}</span>
                  </div>
                  <div className="ap-user-l2">
                    <span className={cx("ap-dot", user.disabled && "off")} />
                    <span>@{user.username} · {superAdmin ? t("初始化创建") : user.role === "admin" ? t("管理员") : t("成员")}</span>
                  </div>
                </div>
                <div className="ap-user-acts">
                  <button className="ap-icon-btn" type="button" title={t("重置密码")} onClick={() => { setPasswordTarget(user); setNewPassword(""); setConfirmPassword(""); }}><KeyRound size={16} /></button>
                  {superAdmin
                    ? <button className="ap-icon-btn" type="button" disabled title={t("受保护，不可禁用或删除")}><Power size={16} /></button>
                    : <button className={cx("ap-icon-btn", user.disabled && "on")} type="button" title={user.disabled ? t("启用账户") : t("禁用账户")} onClick={() => updateUser(user, { disabled: !user.disabled })}><Power size={16} /></button>}
                  {superAdmin
                    ? <button className="ap-icon-btn" type="button" disabled title={t("受保护，不可禁用或删除")}><Trash2 size={16} /></button>
                    : <button className="ap-icon-btn dgr" type="button" title={t("删除账户")} onClick={() => setDeleteTarget(user)}><Trash2 size={16} /></button>}
                </div>
              </div>;
            })}
            {!users.length && <p className="ap-row-note">{t("暂无 Feigram 账户")}</p>}
          </div>
          <div className="ap-card-foot">
            <div className="ap-protect-note"><ShieldCheck size={15} /><span>{t("超级管理员由初始化创建，不可禁用、不可降级、不可删除；成员账户可随时禁用或删除，删除前需二次确认。")}</span></div>
          </div>
        </section>}

        <section className="ap-card">
          <div className="ap-card-head">
            <Send size={17} />
            <b className="ap-card-name">{t("Telegram 账号")}</b>
            <span className="ap-head-sub">{accounts.length}{t(" 个已登录")}</span>
            <span className="ap-card-acts">
              <AccountLogin socket={socket} legalNotice={settings.telegramLegalNotice || legalNotice} onDone={() => onAccountsChanged?.()} compact />
            </span>
          </div>
          <div className="ap-card-body">
            {accounts.map((account) => {
              const native = nativeAccounts.find((item) => item.accountId === account.id);
              const nativeOk = Boolean(native?.ready && !(native.consecutiveFailures > 0));
              const nativeBad = Boolean(native && !native.ready);
              return <div className="ap-user-row" key={account.id}>
                <Avatar accountId={account.id} label={account.displayName || account.label} size={40} />
                <div className="ap-user-c">
                  <div className="ap-user-l1">
                    <b>{account.displayName || account.label}</b>
                    {account.id === accountId && <span className="ap-tag purple">{t("当前")}</span>}
                    {canAdmin && account.authMode === "native" && <span className="ap-tag purple">{t("原生 MTProto")}</span>}
                  </div>
                  <div className="ap-user-l2">
                    <span className={cx("ap-dot", nativeBad ? "err" : account.id === accountId ? "" : "off")} />
                    <span>{account.username ? `@${account.username}` : account.phoneNumber || t("Telegram 账号")}{account.id === accountId ? t(" · 在线") : ""}</span>
                  </div>
                  {canAdmin && native && <small className={cx("native-status", nativeOk && "ready", !nativeOk && native.consecutiveFailures > 0 && "native-status--warn")}>
                    {!native.ready
                      ? (native.error || native.status || t("等待扫码迁移"))
                      : native.consecutiveFailures > 0
                        ? t("连续失败 {p0} 次{p1}", { p0: native.consecutiveFailures, p1: native.lastSuccessAt ? t(" · 最近成功 {p0}", { p0: formatTime(native.lastSuccessAt) }) : "" })
                        : (native.lastSuccessAt ? t("最近成功 {p0}", { p0: formatTime(native.lastSuccessAt) }) : t("Go：原生 session 健康"))}
                  </small>}
                </div>
                <div className="ap-user-acts">
                  {account.id !== accountId && <button className="ap-icon-btn" type="button" title={t("切换账户")} onClick={() => onSwitchAccount(account.id)}><Repeat size={16} /></button>}
                  {canAdmin && account.needsMigration && <button className="ap-icon-btn on" type="button" title={t("迁移到 Go")} onClick={() => migrateAccountToGo(account)}><ArrowRightLeft size={16} /></button>}
                  {canAdmin && <button className="ap-icon-btn" type="button" title={t("重新登录")} onClick={() => startNativeQrLogin(native || { accountId: account.id, displayName: account.displayName || account.label, phone: account.phoneNumber })}><KeyRound size={16} /></button>}
                  <button className="ap-icon-btn dgr" type="button" title={t("退出登录")} onClick={() => onLogoutAccount(account.id)}><LogOut size={16} /></button>
                </div>
              </div>;
            })}
            {!accounts.length && <p className="ap-row-note">{t("暂无 Telegram 账号")}</p>}
          </div>
          <div className="ap-card-foot">
            <div className="ap-hintline"><Info size={13} /><span>{t("扫码登录由 Telegram 官方 App 确认；会话数据保存在服务端本地，可在 Telegram「设备列表」中随时终止。")}</span></div>
          </div>
        </section>
      </div>}

      {/* ========== 页面二：外观 ========== */}
      {page === "appearance" && <div className="ap-grid ap-grid--two">
        <section className="ap-card">
          <div className="ap-card-head">
            <Palette size={17} />
            <b className="ap-card-name">{t("界面与主题")}</b>
            <span className="ap-head-sub">{t("即时生效")}</span>
          </div>
          <div className="ap-card-body">
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("界面语言")}</b><small>{t("切换客户端界面显示语言。")}</small></div>
              <span className="ap-row-ctl"><Seg
                value={getLang()}
                onChange={(value) => setLang(value)}
                label={t("切换界面语言")}
                options={[{ value: "zh", label: "中文" }, { value: "en", label: "English" }]}
              /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("深色主题")}</b><small>{t("夜间模式使用深色界面，也可在 dock 随时切换。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={theme === "dark"} onChange={onToggleTheme} label={t("切换深色主题")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("强调色方案")}</b><small>{t("A 方案为飞牛蓝，B 方案为青绿沉静。")}</small></div>
              <span className="ap-row-ctl"><Seg
                value={scheme}
                onChange={onSchemeChange}
                label={t("切换视觉方案")}
                options={[{ value: "A", label: t("A 蓝") }, { value: "B", label: t("B 青绿") }]}
              /></span>
            </div>
          </div>
          <div className="ap-card-foot">
            <div className="ap-hintline"><Info size={13} /><span>{t("这里的主题与强调色会即时预览整站效果，无需手动保存。")}</span></div>
          </div>
        </section>

        <section className="ap-card">
          <div className="ap-card-head">
            <Image size={17} />
            <b className="ap-card-name">{t("媒体预览")}</b>
            <span className="ap-head-sub">{t("浏览体验")}</span>
          </div>
          <div className="ap-card-body">
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("显示媒体预览")}</b><small>{t("在会话列表与聊天中直接显示图片、视频缩略图。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.privacyMediaPreview} onChange={() => onUpdateSetting({ privacyMediaPreview: !appSettings.privacyMediaPreview })} label={t("显示媒体预览")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("视频在线播放")}</b><small>{t("视频与语音的预览播放来源。")}</small></div>
              <span className="ap-row-ctl"><Seg
                value={appSettings.playerMode}
                onChange={(value) => onUpdateSetting({ playerMode: value })}
                label={t("视频在线播放模式")}
                options={[{ value: "browser", label: t("浏览器") }, { value: "local", label: t("本地") }]}
              /></span>
            </div>
          </div>
          <div className="ap-card-foot">
            <div className="ap-hintline"><Info size={13} /><span>{t("关闭媒体预览可显著降低流量消耗，已缓存的缩略图仍会显示。推荐优先使用浏览器在线播放；遇到不支持的编码时切换本地播放器。")}</span></div>
          </div>
        </section>
      </div>}

      {/* ========== 页面三：隐私与安全 ========== */}
      {page === "privacy" && <div className="ap-grid ap-grid--two">
        <section className="ap-card">
          <div className="ap-card-head">
            <Bell size={17} />
            <b className="ap-card-name">{t("通知")}</b>
            <span className="ap-head-sub">{t("桌面与系统通知")}</span>
          </div>
          <div className="ap-card-body">
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("接收新消息通知")}</b><small>{t("关闭后将不再弹出任何新消息提醒。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.notificationEnabled} onChange={() => onUpdateSetting({ notificationEnabled: !appSettings.notificationEnabled })} label={t("接收新消息通知")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("通知显示消息预览")}</b><small>{t("通知横幅中直接显示消息内容摘要。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.notificationPreview} onChange={() => onUpdateSetting({ notificationPreview: !appSettings.notificationPreview })} label={t("通知显示消息预览")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("群聊显示发信人")}</b><small>{t("群消息通知与气泡注明发信人昵称，便于区分。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.messageShowSender} onChange={() => onUpdateSetting({ messageShowSender: !appSettings.messageShowSender })} label={t("群聊消息显示发言人")} /></span>
            </div>
          </div>
          {notificationPermission === "default" && <div className="ap-perm">
            <button type="button" className="ap-btn ap-btn--block" onClick={onRequestNotificationPermission}><Bell size={15} />{t("申请桌面通知权限")}</button>
            <small>{t("开启后，收到新消息时会弹系统通知。")}</small>
          </div>}
          {notificationPermission === "denied" && <div className="ap-perm">
            <small>{t("桌面通知权限已被浏览器拒绝；请在浏览器站点设置中允许「通知」后刷新页面。")}</small>
          </div>}
          <div className="ap-card-foot">
            <div className="ap-hintline"><Info size={13} /><span>{t("通知偏好保存在服务端设置中心，登录同一 Feigram 账户的所有设备同步生效。")}</span></div>
          </div>
        </section>

        <section className="ap-card">
          <div className="ap-card-head">
            <Shield size={17} />
            <b className="ap-card-name">{t("会话与数据")}</b>
            <span className="ap-head-sub">{t("同步与隐私行为")}</span>
          </div>
          <div className="ap-card-body">
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("同步聊天文件夹")}</b><small>{t("同步 Telegram 聊天文件夹，退出群组的共享目录仍可追溯。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.foldersEnabled} onChange={() => onUpdateSetting({ foldersEnabled: !appSettings.foldersEnabled })} label={t("同步 Telegram 聊天文件夹")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("显示归档会话")}</b><small>{t("在会话列表顶部显示归档文件夹入口。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.foldersShowArchived} onChange={() => onUpdateSetting({ foldersShowArchived: !appSettings.foldersShowArchived })} label={t("会话列表显示归档会话")} /></span>
            </div>
            <div className="ap-row">
              <div className="ap-row-lab"><b>{t("自动选中首个会话")}</b><small>{t("打开账号后自动选择第一个会话。")}</small></div>
              <span className="ap-row-ctl"><Toggle on={appSettings.foldersAutoSelectFirst} onChange={() => onUpdateSetting({ foldersAutoSelectFirst: !appSettings.foldersAutoSelectFirst })} label={t("打开账号后自动选择第一个会话")} /></span>
            </div>
            <div className="ap-row ap-row--col">
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div className="ap-row-lab" style={{ flex: 1 }}><b>{t("关闭窗口前确认提示")}</b><small>{t("关闭窗口时弹出确认，防止误触退出。")}</small></div>
                <span className="ap-row-ctl"><Toggle on={appSettings.windowCloseConfirm} onChange={() => onUpdateSetting({ windowCloseConfirm: !appSettings.windowCloseConfirm })} label={t("关闭窗口前显示确认提示")} /></span>
              </div>
              <div className="ap-hintline"><Info size={13} /><span>{t("fnOS 适用项：fnOS 桌面为应用窗口，系统未提供「最小化到托盘」接口；开启后在 fnOS 宿主内点击窗口关闭按钮会先弹出确认，防止误关。后台下载与消息同步始终不受窗口关闭影响。")}</span></div>
            </div>
          </div>
        </section>
      </div>}

      {/* ========== 页面四：服务端设置 ========== */}
      {canAdmin && page === "server" && <form className="ap-stack" onSubmit={saveSettings}>
        <div className="ap-grid">

          {/* 接入凭据 */}
          <section className="ap-card">
            <div className="ap-card-head">
              <KeyRound size={17} />
              <b className="ap-card-name">{t("接入凭据")}</b>
              <span className="ap-head-sub">Telegram API</span>
            </div>
            <div className="ap-card-body">
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("API 凭据")}</b><small>{t("构建期已内置官方申请的 api_id / api_hash，账户零配置即可登录。")}</small></div>
                <span className="ap-row-ctl"><span className={cx("ap-state-badge", credSet ? "ok" : "off")}>{credSet ? t("已内置") : t("未设置")}</span></span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>api_id</b><small>{t("内置值已脱敏保存，可在此覆盖为自有凭据。")}</small></div>
                <span className="ap-row-ctl" style={{ flex: "0 1 220px" }}>
                  <input className="ap-inline-input" type="password" inputMode="numeric" autoComplete="off" value={settings.telegramApiId} onChange={(e) => setSettings({ ...settings, telegramApiId: e.target.value })} placeholder={apiIdPlaceholder} />
                </span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>api_hash</b><small>{t("保存后立即生效，原内置凭据自动回落。")}</small></div>
                <span className="ap-row-ctl" style={{ flex: "0 1 220px" }}>
                  <input className="ap-inline-input" type="password" autoComplete="off" value={settings.telegramApiHash} onChange={(e) => setSettings({ ...settings, telegramApiHash: e.target.value })} placeholder={hashPlaceholder} />
                </span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("公开访问地址")}</b><small>{t("对外分享链接使用的基础地址。")}</small></div>
                <span className="ap-row-ctl" style={{ flex: "0 1 240px" }}>
                  <input className="ap-inline-input" value={settings.publicBaseUrl} onChange={(e) => setSettings({ ...settings, publicBaseUrl: e.target.value })} placeholder="https://feigram.example.com" required />
                </span>
              </div>
            </div>
            {settings.telegramLegalNotice ? <p className="legal-notice">{settings.telegramLegalNotice}</p> : null}
          </section>

          {/* 下载引擎 */}
          <section className="ap-card">
            <div className="ap-card-head">
              <Download size={17} />
              <b className="ap-card-name">{t("下载引擎")}</b>
              <span className="ap-head-sub">Go 原生 MTProto</span>
            </div>
            <div className="ap-card-body">
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("引擎模式")}</b><small>{t("Go 侧直连 Telegram DC，不经浏览器转发。")}</small></div>
                <span className="ap-row-ctl"><span className="ap-tag purple">native-mtproto</span></span>
              </div>
              <div className="ap-row ap-row--col">
                <div className="ap-row-lab"><b>{t("基础缓存下载位置")}</b><small>{t("图片 / 视频 / 文件缓存默认存放在该目录下的对应子目录。")}</small></div>
                <input className="ap-inline-input mono" value={settings.cacheBaseDir} onChange={(e) => setSettings({ ...settings, cacheBaseDir: e.target.value })} placeholder="/data/downloads" required />
              </div>
              <div className="ap-row ap-row--col">
                <div className="ap-row-lab"><b>{t("分类缓存位置")}</b><small>{t("留空则使用基础缓存下的 images / videos / files 子目录。")}</small></div>
                <div style={{ display: "grid", gap: 8 }}>
                  <input className="ap-inline-input mono" value={settings.imageCacheDir} onChange={(e) => setSettings({ ...settings, imageCacheDir: e.target.value })} placeholder={t("图片缓存位置")} />
                  <input className="ap-inline-input mono" value={settings.videoCacheDir} onChange={(e) => setSettings({ ...settings, videoCacheDir: e.target.value })} placeholder={t("视频缓存位置")} />
                  <input className="ap-inline-input mono" value={settings.fileCacheDir} onChange={(e) => setSettings({ ...settings, fileCacheDir: e.target.value })} placeholder={t("文件缓存位置")} />
                </div>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("缓存保留天数")}</b><small>{t("超过时限的缓存文件自动清理。")}</small></div>
                <span className="ap-row-ctl">
                  <select className="ap-inline-input" style={{ width: "auto" }} value={String(settings.cacheRetentionDays)} onChange={(e) => setSettings({ ...settings, cacheRetentionDays: e.target.value })}>
                    {!["7", "30", "90", "180", "365"].includes(String(settings.cacheRetentionDays)) ? <option value={String(settings.cacheRetentionDays)}>{settings.cacheRetentionDays}{t(" 天")}</option> : null}
                    {["7", "30", "90", "180", "365"].map((d) => <option value={d} key={d}>{d}{t(" 天")}</option>)}
                  </select>
                </span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("视频在线播放")}</b><small>{t("推荐浏览器在线播放；不支持的编码切换本地播放器。")}</small></div>
                <span className="ap-row-ctl"><Seg
                  value={settings.playerMode}
                  onChange={(value) => setSettings({ ...settings, playerMode: value })}
                  label={t("视频在线播放模式")}
                  options={[{ value: "browser", label: t("浏览器") }, { value: "local", label: t("本地") }]}
                /></span>
              </div>
              {downloaderState && <>
                <div className="ap-row">
                  <div className="ap-row-lab"><b>{t("Go 下载队列")}</b><small>{downloaderState.config?.enabled !== false ? t("已启用，任务自动排队下载。") : t("已暂停，新任务只入队不下载。")}</small></div>
                  <span className="ap-row-ctl"><Toggle on={downloaderState.config?.enabled !== false} onChange={() => saveDownloaderConfig({ enabled: downloaderState.config?.enabled === false })} label={t("Go 下载队列")} /></span>
                </div>
                <div className="ap-row">
                  <div className="ap-row-lab"><b>{t("并发任务数")}</b><small>{t("同时进行的下载任务上限。")}</small></div>
                  <span className="ap-row-ctl"><Seg
                    value={String(downloaderState.config?.concurrency || 1)}
                    onChange={(value) => saveDownloaderConfig({ concurrency: Number(value) })}
                    label={t("Go 并发")}
                    options={[1, 2, 3, 4].concat(Number(downloaderState.config?.concurrency) > 4 ? [Number(downloaderState.config.concurrency)] : []).map((value) => ({ value: String(value), label: String(value) }))}
                  /></span>
                </div>
                <div className="ap-row">
                  <div className="ap-row-lab"><b>{t("速率限制")}</b><small>{t("单任务限速，0 表示不限速。")}</small></div>
                  <span className="ap-row-ctl">
                    <select className="ap-inline-input" style={{ width: "auto" }} value={String(downloaderState.config?.rateLimitBps || 0)} onChange={(e) => saveDownloaderConfig({ rateLimitBps: Number(e.target.value) })}>
                      <option value="0">{t("不限速")}</option>
                      <option value={String(1024 * 1024)}>1 MB/s</option>
                      <option value={String(5 * 1024 * 1024)}>5 MB/s</option>
                      <option value={String(10 * 1024 * 1024)}>10 MB/s</option>
                    </select>
                  </span>
                </div>
                <div className="ap-row">
                  <div className="ap-row-lab"><b>{t("下载模式")}</b><small>{t("稳妥为单任务串行最稳，高速为多任务并行。")}</small></div>
                  <span className="ap-row-ctl">
                    <select className="ap-inline-input" style={{ width: "auto" }} value={downloaderState.config?.mode || "conservative"} onChange={(e) => saveDownloaderConfig({ mode: e.target.value })}>
                      <option value="conservative">{t("稳妥模式")}</option>
                      <option value="fast">{t("高速模式")}</option>
                    </select>
                  </span>
                </div>
              </>}
            </div>
          </section>

          {/* 网络代理 */}
          <section className="ap-card">
            <div className="ap-card-head">
              <Cloud size={17} />
              <b className="ap-card-name">{t("网络代理")}</b>
              <span className="ap-head-sub">{t("下载与登录通道")}</span>
            </div>
            <div className="ap-card-body">
              <div className="ap-row ap-row--col">
                <div className="ap-row-lab"><b>{t("代理地址")}</b><small>{t("支持 socks5 / http；留空则直连。生效于 Go 引擎侧。")}</small></div>
                <input className="ap-inline-input mono" value={settings.proxyUrl} onChange={(e) => setSettings({ ...settings, proxyUrl: e.target.value })} placeholder="socks5://127.0.0.1:7890" spellCheck={false} />
              </div>
              <div className="ap-row ap-row--col">
                <div className="ap-row-lab"><b>{t("Go 下载服务地址")}</b><small>{t("Node 网关桥接 Go 引擎的内部地址。")}</small></div>
                <input className="ap-inline-input mono" value={settings.downloaderSidecarUrl} onChange={(e) => setSettings({ ...settings, downloaderSidecarUrl: e.target.value })} placeholder="http://127.0.0.1:3090" spellCheck={false} />
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("当前状态")}</b><small>{t("最近一次代理生效探测结果。")}</small></div>
                <span className="ap-row-ctl">
                  {downloaderState?.proxy
                    ? <span className={cx("ap-state-badge", downloaderState.proxy.source === "invalid" ? "dgr" : "ok")}><span className="ap-dot" />{downloaderState.proxy.source === "invalid" ? t("未生效") : t("已生效")}</span>
                    : <span className="ap-state-badge off">{t("暂无数据")}</span>}
                </span>
              </div>
            </div>
            <div className="ap-card-foot">
              <div className="ap-hintline"><Info size={13} /><span>{downloaderState?.proxy?.error
                ? downloaderState.proxy.error
                : t("Telegram 登录、会话与媒体下载都由 Go 侧出网，代理同时作用于 MTProto 连接与文件下载；留空时回落环境变量（FEIGRAM_PROXY_URL、ALL_PROXY 等）。")}</span></div>
            </div>
          </section>

          {/* 安全与锁定 */}
          <section className="ap-card">
            <div className="ap-card-head">
              <Lock size={17} />
              <b className="ap-card-name">{t("安全与锁定")}</b>
              <span className="ap-head-sub">{t("仅锁定客户端界面")}</span>
            </div>
            <div className="ap-card-body">
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("离开后锁定 Feigram 账户")}</b><small>{t("超时后需重新输入账户密码；后台下载、自动缓存与 Telegram 会话均不受影响。")}</small></div>
                <span className="ap-row-ctl"><Toggle on={Boolean(settings.idleLockEnabled)} onChange={() => setSettings({ ...settings, idleLockEnabled: !settings.idleLockEnabled })} label={t("离开后锁定")} /></span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("锁定时长")}</b><small>{t("无真实交互达到该时长后锁定。")}</small></div>
                <span className="ap-row-ctl">
                  <select className="ap-inline-input" style={{ width: "auto" }} disabled={!settings.idleLockEnabled} value={String(settings.idleLockMinutes)} onChange={(e) => setSettings({ ...settings, idleLockMinutes: e.target.value })}>
                    {!["1", "3", "5", "10", "15", "30", "60", "120"].includes(String(settings.idleLockMinutes))
                      ? <option value={String(settings.idleLockMinutes)}>{settings.idleLockMinutes}{t(" 分钟")}</option>
                      : null}
                    {["1", "3", "5", "10", "15", "30", "60", "120"].map((min) => <option value={min} key={min}>{min}{t(" 分钟")}</option>)}
                  </select>
                </span>
              </div>
              <div className="ap-row">
                <div className="ap-row-lab"><b>{t("后台轮询不续期")}</b><small>{t("仅点击 / 键盘 / 滚动等真实操作会推迟锁定。")}</small></div>
                <span className="ap-row-ctl"><span className="ap-state-badge ok">{t("默认开启")}</span></span>
              </div>
            </div>
          </section>
        </div>

        <div className="ap-form-footer">
          {saved && <p className="ap-success">{saved}</p>}
          <button className="ap-btn ap-btn--sec" type="button" onClick={resetSettings}>{t("重置")}</button>
          <button className="ap-btn ap-btn--primary" type="submit"><Check size={15} />{t("保存设置")}</button>
        </div>
      </form>}

      {/* ========== 页面五：运行诊断 ========== */}
      {canAdmin && page === "diag" && (() => {
        const linkedNative = nativeAccounts.filter((item) => item.linked !== false);
        const nativeReady = linkedNative.filter((item) => item.ready && !(item.consecutiveFailures > 0)).length;
        const diagTasks = Array.isArray(downloaderState?.tasks) ? downloaderState.tasks : [];
        const failCount = diagTasks.filter((task) => task.status === "error" || task.status === "failed").length;
        const zombieSlots = typeof downloaderState?.runningSlots === "number"
          ? downloaderState.runningSlots - Number(downloaderState.running || 0)
          : 0;
        return <div className="ap-stack">
          {/* 状态总览（stat 卡） */}
          {diagnostics ? <div className="ap-stat-grid">
            <div className="ap-stat">
              <div className="k"><Server size={15} />{t("Node 网关")}</div>
              <div className="v"><span className="ap-state-badge ok"><span className="ap-dot" />{t("运行中")}</span><small>v{diagnostics.app?.version || "-"}</small></div>
            </div>
            <div className="ap-stat">
              <div className="k"><Gauge size={15} />{t("Go 下载引擎")}</div>
              <div className="v">
                <span className={cx("ap-state-badge", downloaderState?.ok ? "ok" : "dgr")}><span className="ap-dot" />{downloaderState?.ok ? t("运行中") : t("未连接")}</span>
                <small>{downloaderState?.version ? `v${downloaderState.version}` : ""}{downloaderState?.uptime ? ` · ${t("{p0} 分钟", { p0: Math.floor(downloaderState.uptime / 60) })}` : ""}</small>
              </div>
            </div>
            <div className="ap-stat">
              <div className="k"><Send size={15} />{t("MTProto 连接")}</div>
              <div className="v">
                <span className={cx("ap-state-badge", nativeReady > 0 ? "ok" : "off")}><span className="ap-dot" />{nativeReady > 0 ? t("正常") : t("待检查")}</span>
                <small>{linkedNative.length ? `${nativeReady}/${linkedNative.length} ${t("可用")}` : t("暂无原生会话")}</small>
              </div>
            </div>
            <div className="ap-stat">
              <div className="k"><HardDrive size={15} />{t("磁盘占用")}</div>
              <div className="v">{formatBytes(diagnostics.cache?.bytes)}<small>{diagnostics.cache?.silentCacheTasks || 0} {t("后台缓存任务")}</small></div>
            </div>
          </div> : <section className="ap-card"><div className="ap-card-body"><p className="ap-row-note">{t("点击「重新检测」查看系统状态")}</p></div></section>}

          {/* 任务概览 */}
          <section className="ap-card">
            <div className="ap-card-head">
              <Download size={17} />
              <b className="ap-card-name">{t("任务概览")}</b>
              <span className="ap-card-acts">
                <button className="ap-btn ap-btn--sec ap-btn--sm" type="button" onClick={checkUpdates}><Download size={14} />{t("检查更新")}</button>
                <button className="ap-btn ap-btn--sec ap-btn--sm" type="button" onClick={() => runCacheSpeedTest(false)} disabled={cacheSpeedTesting}><Play size={14} />{cacheSpeedTesting ? t("测速中") : t("缓存速度")}</button>
                <button className="ap-btn ap-btn--sec ap-btn--sm" type="button" onClick={() => runCacheSpeedTest(true)} disabled={cacheSpeedTesting}><Play size={14} />{t("抽样测速")}</button>
                <button className="ap-btn ap-btn--sec ap-btn--sm" type="button" onClick={loadDiagnostics} disabled={diagBusy}><RefreshCw size={14} className={cx(diagBusy && "ap-spin")} />{t("重新检测")}</button>
              </span>
            </div>
            <div className="ap-mini-stats">
              <div className="ms"><b>{downloaderState?.running ?? diagTasks.length}</b><small>{t("手动下载 · 进行中")}</small></div>
              <div className="ms"><b>{diagnostics?.cache?.silentCacheTasks || 0}</b><small>{t("自动缓存 · 后台")}</small></div>
              <div className="ms"><b style={{ color: failCount ? "var(--fn-danger)" : "var(--fn-success)" }}>{failCount}</b><small>{t("失败任务")}</small></div>
              <div className="ms"><b>{downloaderState?.runningSlots ?? downloaderState?.taskCount ?? "-"}</b><small>{t("调度坑位")}</small></div>
            </div>
          </section>

          {/* Go 下载服务补充信息（探测/僵尸坑位/策略说明） */}
          {downloaderState && (zombieSlots > 0 || downloaderState.error || downloaderState.strategy || downloaderState.nativeMTProto?.note || Object.keys(downloaderState.mediaProbes || {}).length > 0) && <section className="ap-card">
            <div className="ap-card-head">
              <CloudDownload size={17} />
              <b className="ap-card-name">{t("Go 下载服务")}</b>
              <span className={cx("ap-state-badge", downloaderState.ok ? "ok" : "dgr")}><span className="ap-dot" />{downloaderState.ok ? t("运行中") : t("未连接")}</span>
            </div>
            <div className="ap-card-body">
              {zombieSlots > 0 && <p className="ap-error" style={{ marginBottom: 10 }}>{t("检测到 {p0} 个僵尸调度坑位（任务状态已非下载中，但旧执行协程未退出）。调度循环会自动清理；若持续出现请查看 Go 下载日志中的「清理幻影 running 占坑」。", { p0: zombieSlots })}</p>}
              {downloaderState.error && <p className="ap-error" style={{ marginBottom: 10 }}>{downloaderState.error}</p>}
              {Object.entries(downloaderState.mediaProbes || {}).map(([key, probe]) => (
                <div className="ap-logpaths" key={`probe-${key}`} style={{ margin: "0 0 10px" }}>
                  <p><strong>{t("媒体 DC 探测（")}{key}）</strong>{probe.summary || "-"}</p>
                  <p>
                    {Array.isArray(probe.results) && probe.results.length
                      ? probe.results.map((r) => (
                        <span key={r.dc} style={{ marginRight: 12 }}>
                          {t("DC{p0} {p1}{p2}{p3}", { p0: r.dc, p1: r.ok ? "✓" : "✗", p2: r.durationMs != null ? ` ${r.durationMs}ms` : "", p3: r.ok && r.mtpOk === true ? t(" · MT握手✓") : r.ok && r.mtpOk === false ? t(" · MT握手✗(未真正转发)") : "" })}
                        </span>
                      ))
                      : t("暂无明细")}
                  </p>
                </div>
              ))}
              {downloaderState.nativeMTProto?.note && <p className="ap-hint">{downloaderState.nativeMTProto.note}</p>}
              {downloaderState.strategy && <p className="ap-hint">{downloaderState.strategy}</p>}
            </div>
          </section>}

          {/* 目录与日志路径 */}
          {diagnostics && <section className="ap-card">
            <div className="ap-card-head">
              <Folder size={17} />
              <b className="ap-card-name">{t("目录与日志")}</b>
            </div>
            <div className="ap-path-list">
              <div className="ap-path"><span>{t("数据目录")}</span><code>{diagnostics.paths?.dataDir}</code></div>
              <div className="ap-path"><span>{t("缓存目录")}</span><code>{diagnostics.paths?.cacheBase}</code></div>
              <div className="ap-path"><span>{t("日志文件")}</span><code>{diagnostics.paths?.logFile || t("未设置")}</code></div>
              <div className="ap-path"><span>{t("Go 下载日志")}</span><code>{diagnostics.paths?.downloaderLogFile || t("未设置")}</code></div>
            </div>
          </section>}

        {(nativeAccounts.length > 0) && (() => {
          const linked = nativeAccounts.filter((item) => item.linked !== false);
          const orphans = nativeAccounts.filter((item) => item.linked === false);
          const renderRow = (item, orphan = false) => (
            <div className="native-account-row" key={`${item.userId}:${item.accountId}`}>
              <div>
                <strong>{item.displayName || item.phone || item.accountId}</strong>
                <p>{item.ready ? t("Go MTProto session 健康") : item.error || t("等待 Go 重新登录生成原生 session")}</p>
                <small>
                  {item.consecutiveFailures > 0 ? t("连续失败 {p0} 次{p1}", { p0: item.consecutiveFailures, p1: item.lastSuccessAt ? t("（最近成功 {p0}）", { p0: formatTime(item.lastSuccessAt) }) : "" }) : item.lastSuccessAt ? t("最近成功 {p0}", { p0: formatTime(item.lastSuccessAt) }) : ""}
                  {orphan ? t(" · 残留记录（无对应应用内账号）") : ""}
                </small>
              </div>
              <span className={item.ready ? "status-ok" : "status-bad"}>{item.sessionSet ? item.status : t("未迁移")}</span>
              {orphan
                ? <button className="icon-button danger-button" type="button" onClick={() => deleteOrphanNative(item)}>{t("清理")}</button>
                : <button className="icon-button" type="button" onClick={() => checkNativeAccount(item.accountId)}>{t("健康检查")}</button>}
            </div>
          );
          return <>
            {linked.length > 0 && <section className="ap-card">
              <div className="ap-card-head">
                <ShieldCheck size={17} />
                <b className="ap-card-name">{t("Go 原生账号")}</b>
                <span className={cx("ap-state-badge", linked.filter((item) => item.ready).length === linked.length ? "ok" : "warn")}><span className="ap-dot" />{linked.filter((item) => item.ready).length} / {linked.length}{t(" 可用")}</span>
              </div>
              <div className="native-account-list">{linked.map((item) => renderRow(item))}</div>
              {linked.length > 1 && <div className="ap-card-body"><p className="ap-hint">{t("列表中同手机号出现多条记录时，可对不需要的账号点「退出登录」清理（登出会同时删除其 Go 会话记录）。")}</p></div>}
            </section>}
            {orphans.length > 0 && <section className="ap-card">
              <div className="ap-card-head">
                <Trash2 size={17} />
                <b className="ap-card-name">{t("残留记录")}</b>
                <span className="ap-state-badge warn">{orphans.length}{t(" 条可清理")}</span>
              </div>
              <div className="native-account-list">{orphans.map((item) => renderRow(item, true))}</div>
              <div className="ap-card-body"><p className="ap-hint">{t("这些记录没有对应的应用内账号，多半来自中途放弃的登录流程，不影响使用；点「清理」可从 Go 会话库中删除。")}</p></div>
            </section>}
          </>;
        })()}

        {cacheSpeedTest && <section className="ap-card">
          <div className="ap-card-head">
            <Gauge size={17} />
            <b className="ap-card-name">{t("缓存速度诊断")}</b>
            <span className={cx("ap-state-badge", cacheSpeedTest.ok ? "ok" : "dgr")}><span className="ap-dot" />{cacheSpeedTest.ok ? t("完成") : t("异常")}</span>
          </div>
          <div className="ap-kpis">
            <div className="ap-kpi"><span>{t("实测速度")}</span><strong>{formatBytes(cacheSpeedTest.result?.speedBps || 0)}/s</strong></div>
            <div className="ap-kpi"><span>{t("诊断方式")}</span><strong>{cacheSpeedTest.mode === "aggregate" ? t("运行聚合") : t("抽样读取")}</strong></div>
            <div className="ap-kpi"><span>{t("读取样本")}</span><strong>{formatBytes(cacheSpeedTest.result?.bytesRead || 0)}</strong></div>
            <div className="ap-kpi"><span>{t("耗时")}</span><strong>{cacheSpeedTest.result?.durationMs ? `${cacheSpeedTest.result.durationMs} ms` : "-"}</strong></div>
            <div className="ap-kpi"><span>{t("降级次数")}</span><strong>{cacheSpeedTest.result?.fallbackCount || 0}</strong></div>
            <div className="ap-kpi"><span>{t("缓存模式")}</span><strong>{cacheSpeedTest.cacheMode === "fast" ? t("高速（并行）") : t("稳妥（串行）")}</strong></div>
          </div>
          {cacheSpeedTest.task && <div className="ap-logpaths">
            <p><strong>{t("测试文件")}</strong>{cacheSpeedTest.task.fileName || t("Telegram 视频")}</p>
            <p><strong>{t("任务状态")}</strong>{cacheSpeedTest.task.status}{t("，已缓存 ")}{formatBytes(cacheSpeedTest.task.downloaded)} / {formatBytes(cacheSpeedTest.task.size)}</p>
            <p><strong>Telegram DC</strong>{cacheSpeedTest.task.dcId || "-"}</p>
            <p><strong>{t("测试 offset")}</strong>{formatBytes(cacheSpeedTest.task.testOffset || 0)}</p>
          </div>}
          {(cacheSpeedTest.error || cacheSpeedTest.note) && <div className="ap-card-body">
            {cacheSpeedTest.error && <p className="ap-error">{cacheSpeedTest.error}</p>}
            {cacheSpeedTest.note && <p className="ap-hint">{cacheSpeedTest.note}</p>}
          </div>}
          <div className="ap-card-body"><p className="ap-hint">{t("诊断速度来自 Go 队列的真实运行任务；如果运行数为 0，速度也会归零，避免排队任务残留速度造成误判。")}</p></div>
        </section>}

        {updateInfo && <div className="update-card">
          <strong>{updateInfo.updateAvailable ? t("发现新版本") : t("当前版本已是最新或暂未发现发布版")}</strong>
          <span>{t("当前：")}{updateInfo.current || "-"}{t(" / 最新：")}{updateInfo.latest || "-"}</span>
          {updateInfo.error && <small>{updateInfo.error}</small>}
          {updateInfo.url && <a href={updateInfo.url} target="_blank" rel="noreferrer">{t("打开发布页")}</a>}
        </div>}

        {diagnostics?.logTail && <LogViewer
          title={t("Node 服务日志（最近 200 行，含历史运行记录）")}
          entries={diagnostics?.nodeLogEntries}
          rawTail={diagnostics?.logTail}
          onClear={() => clearLogs("node")}
          clearBusy={clearingLog === "node"}
        />}
        {diagnostics?.downloaderLogTail && <LogViewer
          title={t("Go 下载服务日志（最近 200 行，含历史运行记录）")}
          entries={diagnostics?.downloaderLogEntries}
          rawTail={diagnostics?.downloaderLogTail}
          onClear={() => clearLogs("downloader")}
          clearBusy={clearingLog === "downloader"}
        />}
        </div>;
      })()}

      {/* ========== 页面六：关于我们 ========== */}
      {page === "about" && <div className="ap-grid">
        <section className="ap-card">
          <div className="ap-card-head">
            <FileText size={17} />
            <b className="ap-card-name">{t("关于 Feigram")}</b>
            {about?.version && <span className="ap-head-sub">v{about.version}</span>}
          </div>
          <div className="ap-card-body">
            {(about?.body || "").split("\n").filter(Boolean).map((line, index) => <p className="ap-doc-p" key={index}>{line}</p>)}
            <div className="ap-about-links">
              {about?.publisherName && <span className="ap-tag purple">{t("发布者")}{about.publisherName}</span>}
              {about?.releaseUrl && <a className="ap-btn ap-btn--sec ap-btn--sm" href={about.releaseUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} />{t("发布仓库")}</a>}
              {about?.privacyPolicyUrl && <a className="ap-btn ap-btn--sec ap-btn--sm" href={about.privacyPolicyUrl} target="_blank" rel="noreferrer">{t("隐私政策")}</a>}
              {about?.termsUrl && <a className="ap-btn ap-btn--sec ap-btn--sm" href={about.termsUrl} target="_blank" rel="noreferrer">{t("服务条款")}</a>}
              {about?.supportEmail && <a className="ap-btn ap-btn--sec ap-btn--sm" href={`mailto:${about.supportEmail}`}>{t("支持邮箱")}</a>}
            </div>
          </div>
        </section>

        <section className="ap-card">
          <div className="ap-card-head">
            <Info size={17} />
            <b className="ap-card-name">{t("风险与说明提示")}</b>
            <span className="ap-head-sub">{(about?.notices || []).length}{t(" 条 · 汇总自应用内各处提示")}</span>
          </div>
          <div className="ap-card-body">
            {(about?.notices || []).map((notice) => <div className="legal-notice" key={notice.id || notice.title}>
              <strong>{notice.title}</strong>
              <p>{notice.body}</p>
            </div>)}
            {!about?.notices?.length && appSettings?.telegramLegalNotice && <div className="legal-notice"><p>{appSettings.telegramLegalNotice}</p></div>}
          </div>
          <div className="ap-card-foot">
            <div className="ap-hintline"><Info size={13} /><span>{t("这些提示同样出现在登录面板、设置中心与诊断页的对应位置；此处为汇总视图，便于统一查阅。")}</span></div>
          </div>
        </section>

        <section className="ap-card">
          <div className="ap-card-head">
            <ShieldCheck size={17} />
            <b className="ap-card-name">{t("免责声明")}</b>
            <span className="ap-head-sub">{t("使用本应用前请完整阅读")}</span>
          </div>
          <div className="ap-card-body ap-doc">
            {(about?.disclaimer || []).map((section) => <div className="ap-doc-sec" key={section.heading}>
              <h4>{section.heading}</h4>
              <p>{section.body}</p>
            </div>)}
          </div>
        </section>

        <section className="ap-card">
          <div className="ap-card-head">
            <Shield size={17} />
            <b className="ap-card-name">{t("隐私保护协议")}</b>
            <span className="ap-head-sub">{t("数据仅保存在你的自托管环境")}</span>
          </div>
          <div className="ap-card-body ap-doc">
            {(about?.privacyPolicy || []).map((section) => <div className="ap-doc-sec" key={section.heading}>
              <h4>{section.heading}</h4>
              <p>{section.body}</p>
            </div>)}
          </div>
        </section>
      </div>}

      {/* ========== 弹窗：扫码 / 删除确认 / 重置密码 ========== */}
      {nativeQr && <div className="qr-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setNativeQr(null)}>
        <div className="qr-login-panel" role="dialog" aria-modal="true" aria-label={t("Telegram App 扫码登录 Go")}>
          <button className="close mini-close" type="button" onClick={() => setNativeQr(null)} title={t("关闭")}><X size={18} /></button>
          <h3>{t("Telegram App 扫码登录 Go")}</h3>
          <p>{nativeQr.title || t("Telegram 账号")} · {nativeQr.done ? t("已授权") : nativeQr.status === "error" ? t("登录异常") : t("请用 Telegram 手机客户端扫描二维码")}</p>
          {nativeQr.qrImage && !nativeQr.done && <img src={nativeQr.qrImage} alt="Telegram QR login" />}
          {nativeQr.done && <p className="success">{t("Go 原生 MTProto session 已生成，请关闭弹窗后连续执行两次健康检查。")}</p>}
          {nativeQr.error && <p className="error">{nativeQr.error}</p>}
          {nativeQr.expires && !nativeQr.done && <small>{t("二维码有效期：")}{formatTime(nativeQr.expires)}{t("，过期会自动刷新。")}</small>}
          {!nativeQr.done && <button className="icon-button" type="button" onClick={fallbackToCodeLogin}>{t("扫不了码？改用验证码登录")}</button>}
        </div>
      </div>}

      {/* ========== 弹窗：添加 Feigram 账户 ========== */}
      {addUserOpen && <div className="admin-alert-mask" onMouseDown={(event) => event.target === event.currentTarget && setAddUserOpen(false)}>
        <form className="admin-alert" role="dialog" aria-modal="true" aria-label={t("添加 Feigram 账户")} onSubmit={createUser}>
          <div className="admin-alert-head"><Plus size={18} /><b>{t("添加 Feigram 账户")}</b></div>
          <div className="admin-alert-body">
            {error && <p className="ap-error" style={{ margin: 0 }}>{error}</p>}
            <label className="ap-field"><span>{t("用户名")}</span><input className="ap-inline-input" placeholder={t("例如 xiaoli")} autoComplete="off" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} required /></label>
            <label className="ap-field"><span>{t("显示名称")}</span><input className="ap-inline-input" placeholder={t("可选，默认同用户名")} value={newUser.displayName} onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })} /></label>
            <label className="ap-field"><span>{t("角色")}</span><select className="ap-inline-input" value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
              <option value="user">{t("成员 · 可使用客户端")}</option>
              <option value="admin">{t("管理员 · 可进入管理后台")}</option>
            </select></label>
            <label className="ap-field"><span>{t("初始密码")}</span><input className="ap-inline-input" type="password" placeholder={t("至少 8 位")} autoComplete="new-password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} minLength={8} required /></label>
            <div className="ap-hintline"><Info size={13} /><span>{t("成员仅能使用客户端；管理员额外拥有管理后台与服务端设置权限。")}</span></div>
          </div>
          <div className="admin-alert-ft">
            <button className="ap-btn ap-btn--sec" type="button" onClick={() => setAddUserOpen(false)}>{t("取消")}</button>
            <button className="ap-btn ap-btn--primary" type="submit" disabled={userBusy}>{t("创建账户")}</button>
          </div>
        </form>
      </div>}

      {/* ========== 弹窗：删除确认 ========== */}
      {deleteTarget && <div className="admin-alert-mask" onMouseDown={(event) => event.target === event.currentTarget && setDeleteTarget(null)}>
        <div className="admin-alert danger" role="alertdialog" aria-modal="true" aria-label={t("确认删除账户")}>
          <div className="admin-alert-head"><AlertTriangle size={18} /><b>{t("删除账户")}</b></div>
          <div className="admin-alert-body">
            <p>{t("即将删除账户")}<b style={{ color: "var(--fn-danger)" }}>{` @${deleteTarget.username}`}</b>{t("。")}</p>
            <div className="ap-warn-box"><AlertTriangle size={14} /><span>{t("删除后该账户立即失效且不可恢复；其下载任务历史将保留在任务库中。")}</span></div>
          </div>
          <div className="admin-alert-ft">
            <button className="ap-btn ap-btn--sec" type="button" onClick={() => setDeleteTarget(null)}>{t("取消")}</button>
            <button className="ap-btn ap-btn--danger" type="button" disabled={userBusy} onClick={deleteUser}><Trash2 size={15} />{t("确认删除")}</button>
          </div>
        </div>
      </div>}

      {passwordTarget && <form className="admin-alert-mask" onMouseDown={(event) => event.target === event.currentTarget && setPasswordTarget(null)} onSubmit={submitNewPassword}>
        <div className="admin-alert" role="dialog" aria-modal="true" aria-label={t("设置新密码")} onMouseDown={(event) => event.stopPropagation()}>
          <div className="admin-alert-head"><KeyRound size={18} /><b>{t("重置密码")} · {passwordTarget.displayName || passwordTarget.username}</b></div>
          <div className="admin-alert-body">
            {error && <p className="ap-error" style={{ margin: 0 }}>{error}</p>}
            <label className="ap-field"><span>{t("新密码（至少 8 位）")}</span><input className="ap-inline-input" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></label>
            <label className="ap-field"><span>{t("确认新密码")}</span><input className="ap-inline-input" type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></label>
          </div>
          <div className="admin-alert-ft">
            <button className="ap-btn ap-btn--sec" type="button" onClick={() => { setPasswordTarget(null); setNewPassword(""); setConfirmPassword(""); }}>{t("取消")}</button>
            <button className="ap-btn ap-btn--primary" type="submit" disabled={userBusy || newPassword.length < 8 || newPassword !== confirmPassword}>{t("确认重置")}</button>
          </div>
        </div>
      </form>}
    </div>
  );
}

// R4.5 · 日志查看器：按级别（错误/警告/信息）着色 + 级别筛选 + 关键词搜索 + 清空按钮。
// R4.12 · 增强：自动滚动跟随（可暂停）+ 导出当前过滤结果为 .txt。
// 优先使用服务端结构化 entries（diagnostics.nodeLogEntries / downloaderLogEntries），
// 旧服务端无 entries 时回退到原始文本并做客户端分级，保证向后兼容。
function clientClassifyLogLevel(text) {
  if (/\b(ERROR|FATAL|ERR|PANIC|CRITICAL|FAIL|失败|错误|异常|timeout|timed out|ECONNREFUSED|ECONNRESET|SIGPIPE|panic|rejected)\b/i.test(text)) return "error";
  if (/\b(WARN|WARNING|警告|DEPRECATED|FLOOD_WAIT|rate.?limit)\b/i.test(text)) return "warn";
  return "info";
}

function LogViewer({ title, entries, rawTail, onClear, clearBusy }) {
  const [levelFilter, setLevelFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [follow, setFollow] = useState(true);
  // 2.6.74：一键复制当前过滤结果（clipboard API + execCommand 降级）
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyDone, setCopyDone] = useState(false);
  const copyTimerRef = useRef(null);
  const linesRef = useRef(null);
  const source = entries && entries.length
    ? entries
    : (rawTail ? rawTail.split("\n").map((t) => t.replace(/\s+$/, "")).filter(Boolean).map((text) => ({ level: clientClassifyLogLevel(text), text })) : []);
  const filtered = source.filter((e) =>
    (levelFilter === "all" || e.level === levelFilter) &&
    (!search || e.text.toLowerCase().includes(search.toLowerCase()))
  );
  const counts = source.reduce((acc, e) => { acc[e.level] = (acc[e.level] || 0) + 1; return acc; }, {});

  // 自动滚动跟随：内容变化时若开关打开且用户没有向上翻阅（距底 <96px），滚到最新一行。
  useEffect(() => {
    const element = linesRef.current;
    if (!follow || !element) return;
    if (element.scrollHeight - element.scrollTop - element.clientHeight < 160) {
      element.scrollTop = element.scrollHeight;
    }
  }, [filtered, follow]);

  // 导出当前过滤结果：Blob 下载为 .txt，文件名带级别与时间便于归档。
  function exportLogs() {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const levelLabel = levelFilter === "all" ? "all" : levelFilter;
    const blob = new Blob([filtered.map((e) => `[${e.level.toUpperCase()}] ${e.text}`).join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `feigram-${title.includes("Go") ? "downloader" : "node"}-${levelLabel}-${stamp}.log`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  // 一键复制当前过滤结果：剪贴板 API 优先，非安全上下文降级 textarea + execCommand。
  async function copyLogs() {
    if (!filtered.length || copyBusy) return;
    const text = filtered.map((e) => `[${e.level.toUpperCase()}] ${e.text}`).join("\n");
    setCopyBusy(true);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      }
    } catch { ok = false; }
    setCopyBusy(false);
    setCopyDone(ok);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyDone(false), 2000);
  }

  return (
    <div className="log-viewer">
      <div className="log-viewer-head">
        <strong>{title}</strong>
        <span className="log-counts">
          <span className="lc-error">{counts.error || 0}{t(" 错误")}</span>
          <span className="lc-warn">{counts.warn || 0}{t(" 警告")}</span>
          <span className="lc-info">{counts.info || 0}{t(" 信息")}</span>
        </span>
        <button className="icon-button" type="button" disabled={!filtered.length || copyBusy} onClick={copyLogs} title={t("复制当前过滤结果到剪贴板")}>
          <Copy size={13} />{copyDone ? t("已复制") : t("复制日志")}
        </button>
        <button className="icon-button" type="button" disabled={!filtered.length} onClick={exportLogs} title={t("导出当前过滤结果为 .txt")}>{t("导出日志")}</button>
        {onClear && <button className="icon-button danger-button" type="button" disabled={clearBusy} onClick={onClear}>{t("清空日志")}</button>}
      </div>
      <div className="log-toolbar">
        <div className="log-level-filter">
          {["all", "error", "warn", "info"].map((lv) => (
            <button key={lv} className={cx("log-level-btn", levelFilter === lv && "active")} type="button" onClick={() => setLevelFilter(lv)}>
              {lv === "all" ? t("全部") : lv === "error" ? t("错误") : lv === "warn" ? t("警告") : t("信息")}
            </button>
          ))}
        </div>
        <input className="log-search" placeholder={t("搜索日志内容…")} value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="log-follow-toggle">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          <span>{t("跟随最新")}</span>
        </label>
      </div>
      <div className="log-lines" ref={linesRef}>
        {filtered.length ? filtered.map((e, i) => (
          <div className={`log-line ${e.level}`} key={i}><span className="log-lv">{e.level.toUpperCase()}</span><span className="log-tx">{e.text}</span></div>
        )) : <div className="empty">{t("没有匹配的日志")}</div>}
      </div>
    </div>
  );
}

function InfoModal({ announcements, about, open, onClose }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal announcement-modal" role="dialog" aria-modal="true" aria-label={t("公告与关于")}>
        <button className="close" onClick={onClose} title={t("关闭")}><X size={18} /></button>
        <h2>{t("公告")}</h2>
        <div className="announcement-list">
          {announcements.map((item) => <article className="announcement-item" key={item.id}>
            <strong>{item.title}</strong>
            <span>{item.version ? `v${item.version} · ` : ""}{formatTime(item.createdAt)}</span>
            <p>{item.body}</p>
          </article>)}
          {!announcements.length && <div className="empty">{t("暂无公告")}</div>}
          <article className="announcement-item about-item">
            <strong>{about?.title || t("关于 Feigram")}</strong>
            <p>{about?.body || t("Feigram 是第三方开发的非官方 Telegram 客户端。")}</p>
            {about?.releaseUrl && <a href={about.releaseUrl} target="_blank" rel="noreferrer">{t("发布仓库")}</a>}
            {about?.privacyPolicyUrl && <a href={about.privacyPolicyUrl} target="_blank" rel="noreferrer">{t("隐私政策")}</a>}
            {about?.termsUrl && <a href={about.termsUrl} target="_blank" rel="noreferrer">{t("服务条款")}</a>}
            {about?.supportEmail && <a href={`mailto:${about.supportEmail}`}>{t("支持邮箱")}</a>}
          </article>
        </div>
      </div>
    </div>
  );
}

/* 后台缓存面板（R4.15）：原管理后台「缓存信息」tab 整块迁入下载模块，
   与下载任务并列成为下载中心的一个子标签；设置项、运行统计、任务列表、
   批量取消与拖拽排序一并搬过来，能力不减。 */
function CachePanel({ silentCacheState = {}, silentCaches = [], onRefresh, onControl, onCancel, onStart }) {
  const [dragId, setDragId] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [error, setError] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  // 任务列表变化时清掉已不存在的选择，避免批量操作指向幽灵任务。
  useEffect(() => {
    setSelectedIds((ids) => ids.filter((id) => silentCaches.some((task) => task.id === id)));
  }, [silentCaches]);

  function toggleSelection(id, checked) {
    setSelectedIds((ids) => {
      const set = new Set(ids);
      if (checked) set.add(id);
      else set.delete(id);
      return [...set];
    });
  }

  async function cancelSelected() {
    if (!selectedIds.length) return;
    setError("");
    try {
      await api("/api/silent-cache/cancel", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds })
      });
      setSelectedIds([]);
      onRefresh?.();
    } catch (err) {
      setError(err.message);
    }
  }

  const conservative = (silentCacheState.mode || "conservative") !== "fast";
  /* R4.49：已完成任务自动移出后台缓存列表——它们已收录进「资源库」，
     继续展示只会让列表越积越长；取消/失败任务仍保留，便于排查与重新排队。 */
  const activeCaches = useMemo(() => silentCaches.filter((task) => task.status !== "completed"), [silentCaches]);
  return (
    <div className="silent-cache-panel">
      <div className="silent-cache-head">
        <strong>{t("后台缓存")}</strong>
        <button className="icon-button" type="button" onClick={onRefresh}><RefreshCw size={14} />{t("刷新")}</button>
      </div>
      {/* R4.46：引擎说明——下载统一走 Go 原生 MTProto（gotd 官方下载内核），
          此处只控制「后台缓存」这类自动任务的调度策略，与手动下载共用同一引擎。 */}
      <p className="silent-cache-engine">{t("下载引擎：Go 原生 MTProto（gotd 官方下载内核）· 支持断点续传与限流自动等待")}</p>
      {/* R4.49：调度控件（开关/速率/并发/模式）与诊断页「Go 下载服务」下发同一份 Go 配置，
          属重复入口——统一收敛到运行诊断页，此处只保留状态展示与任务列表。 */}
      <p className="silent-cache-hint">{t("调度设置（开关 / 限速 / 并发 / 模式）已统一移至「运行诊断 → Go 下载服务」。")}</p>
      <div className="cache-runtime-summary">
        <span><b>{t("运行中")}</b>{silentCacheState.running || 0} / {silentCacheState.effectiveConcurrency || 1}{conservative ? t("（保守模式）") : ""}</span>
        {/* R4.23：移除「传输层 HTTP 回退」统计——单一 Go 原生 MTProto 后恒定，且「回退」一词易误导。 */}
        <span><b>{t("任务数")}</b>{activeCaches.length}</span>
      </div>
      {error && <p className="error">{error}</p>}
      {activeCaches.length > 0 && <div className="silent-cache-bulk">
        <button type="button" className="icon-button" onClick={() => setSelectedIds(activeCaches.map((task) => task.id))}>{t("全选当前")}</button>
        <button type="button" className="icon-button" onClick={() => setSelectedIds([])} disabled={!selectedIds.length}>{t("清空选择")}</button>
        <button type="button" className="icon-button danger-button" onClick={cancelSelected} disabled={!selectedIds.length}>{t("取消选中")}{selectedIds.length ? ` (${selectedIds.length})` : ""}</button>
      </div>}
      <div className="silent-cache-list">
        {activeCaches.map((task) => {
          const progress = task.size ? Math.min(100, Math.round((Number(task.downloaded || 0) / Number(task.size)) * 100)) : 0;
          const statusText = task.status === "running" || task.status === "downloading" ? t("下载中") : task.status === "queued" ? t("排队中") : task.status === "paused" ? t("已暂停") : task.status === "completed" ? t("已完成") : task.status === "cancelled" ? t("已取消") : t("失败");
          return (
            <div
              className="silent-cache-row"
              key={task.id}
              draggable
              onDragStart={() => setDragId(task.id)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                if (dragId && dragId !== task.id) onControl?.({ reorder: { fromId: dragId, toId: task.id } });
                setDragId("");
              }}
              onDragEnd={() => setDragId("")}
            >
              <div className="silent-cache-title">
                <input className="silent-cache-check" type="checkbox" checked={selectedSet.has(task.id)} onChange={(event) => toggleSelection(task.id, event.target.checked)} onClick={(event) => event.stopPropagation()} />
                <strong title={task.fileName}>{task.fileName || t("Telegram 视频")}</strong>
                <span>{statusText}</span>
                {(task.status === "error" || task.status === "paused") && onStart && (
                  <button type="button" title={t("开始，从断点续传")} onClick={() => onStart?.(task)}><Play size={12} /></button>
                )}
                {task.status !== "completed" && task.status !== "cancelled" && <button type="button" title={t("取消缓存")} onClick={() => onCancel?.(task)}><X size={12} /></button>}
              </div>
              <div className="silent-cache-meta">
                <span>{formatBytes(task.downloaded)} / {formatBytes(task.size)}</span>
                <span>{task.status === "running" ? `${formatBytes(task.speedBps)}/s` : "-"}</span>
                <span>{formatTime(task.updatedAt)}</span>
              </div>
              <div className="mini-progress"><i style={{ width: `${progress}%` }} /></div>
              {task.error && <small title={task.error}>{friendlyTaskError(task.error, task.status)}</small>}
            </div>
          );
        })}
        {!activeCaches.length && <div className="empty">{t("暂无进行中的缓存任务——已完成的视频请在「资源库」查看")}</div>}
      </div>
    </div>
  );
}

/* V3.0：统一下载队列——手动下载与后台缓存合并为同一列表，来源用徽章区分，
   状态走 chips 筛选。保留全部既有能力：手动任务操作、缓存断点续传/取消、
   拖拽排序（仅缓存行）、批量取消缓存。 */
function DownloadCenter({ open, downloads, onStart, onCancel, onClear, onDelete, onPlay, silentCacheState = {}, silentCaches = [], onRefreshSilentCaches, onCancelSilentCache, onStartSilentCache, onSilentCacheControl }) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [srcFilter, setSrcFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedCacheIds, setSelectedCacheIds] = useState([]);
  const [bulkError, setBulkError] = useState("");
  const [dragId, setDragId] = useState("");

  // 任务列表变化时清掉已不存在的缓存勾选，避免批量操作指向幽灵任务。
  useEffect(() => {
    setSelectedCacheIds((ids) => ids.filter((id) => silentCaches.some((task) => task.id === id)));
  }, [silentCaches]);

  if (!open) return null;

  const statusText = {
    queued: t("排队中"),
    downloading: t("下载中"),
    running: t("下载中"),
    completed: t("已完成"),
    cancelled: t("已暂停"),
    paused: t("已暂停"),
    error: t("失败")
  };
  const statusKind = (status) => (status === "running" || status === "downloading" ? "downloading" : status === "paused" ? "cancelled" : status);
  const progressFor = (item) => item.size ? Math.min(100, Math.round((Number(item.downloaded || 0) / Number(item.size)) * 100)) : 0;

  // 2.6.58：已完成任务不再滞留下载中心——完成的瞬间即视为转入资源库，
  // 列表只保留进行中/排队/失败/暂停的任务（资源库由 libraryItems 收录 completed）。
  // 2.6.69：自动缓存任务（hidden=true）不进列表——照常下载写本地、
  // 完成后直接入资源库；2.6.71 起图片与文件均隐身，统一队列面板展示隐身数量。
  const hiddenActive = mergeDownloads(downloads).filter((item) => item.hidden && item.status !== "completed").length;
  const unified = [
    ...mergeDownloads(downloads).filter((item) => !item.hidden && item.status !== "completed").map((item) => ({ ...item, src: "manual" })),
    ...silentCaches.filter((item) => item.status !== "completed").map((item) => ({ ...item, src: "cache" }))
  ];
  const srcNav = [
    { key: "all", label: t("全部任务"), count: unified.length },
    { key: "manual", label: t("手动下载"), count: unified.filter((item) => item.src === "manual").length },
    { key: "cache", label: t("自动缓存"), count: unified.filter((item) => item.src === "cache").length }
  ];
  const bySrc = srcFilter === "all" ? unified : unified.filter((item) => item.src === srcFilter);
  const chips = [
    { key: "all", label: t("全部"), count: bySrc.length },
    { key: "downloading", label: t("进行中"), count: bySrc.filter((item) => statusKind(item.status) === "downloading").length },
    { key: "queued", label: t("排队"), count: bySrc.filter((item) => statusKind(item.status) === "queued").length },
    { key: "error", label: t("失败"), count: bySrc.filter((item) => statusKind(item.status) === "error").length }
  ];
  const byQuery = query.trim() ? bySrc.filter((item) => (item.fileName || "").toLowerCase().includes(query.trim().toLowerCase())) : bySrc;
  const visible = statusFilter === "all" ? byQuery : byQuery.filter((item) => statusKind(item.status) === statusFilter);
  const selectedSet = new Set(selectedCacheIds);
  const activeCacheRows = unified.filter((item) => item.src === "cache" && item.status !== "completed" && item.status !== "cancelled");

  // 设计稿头部批量操作：暂停=全部进行中的手动下载；重试=失败/已暂停的手动下载（复用既有单任务 handler）。
  const pauseAllManual = () => {
    mergeDownloads(downloads).filter((item) => ["downloading", "running"].includes(item.status)).forEach((item) => onCancel(item));
  };
  const retryAllManual = () => {
    mergeDownloads(downloads).filter((item) => ["error", "cancelled", "paused"].includes(item.status)).forEach((item) => onStart(item));
  };

  async function cancelSelectedCache() {
    if (!selectedCacheIds.length) return;
    setBulkError("");
    try {
      await api("/api/silent-cache/cancel", { method: "POST", body: JSON.stringify({ ids: selectedCacheIds }) });
      setSelectedCacheIds([]);
      onRefreshSilentCaches?.();
    } catch (err) {
      setBulkError(err.message);
    }
  }

  return (
    <div className="dl-page">
      <aside className="dl-side">
        <label className="dl-search"><Search size={15} /><input placeholder={t("搜索下载任务")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <nav className="dl-side-nav" aria-label={t("任务来源筛选")}>
          {srcNav.map((nav) => <button key={nav.key} type="button" className={cx(srcFilter === nav.key && "active")} onClick={() => setSrcFilter(nav.key)}>
            {nav.key === "manual" ? <CloudDownload size={16} /> : nav.key === "cache" ? <RefreshCw size={16} /> : <Download size={16} />}
            <span>{nav.label}</span>
            <b>{nav.count}</b>
          </button>)}
        </nav>
        <div className="dl-side-note"><b>{t("统一队列")}</b><span>{t("按优先级顺序执行 · 缓存让位手动")}</span>{hiddenActive > 0 && <span className="dl-side-hidden">{t("静默缓存 ")}{hiddenActive}{t(" 项（完成后入资源库）")}</span>}</div>
        {activeCacheRows.length > 0 && (
          <div className="dl-side-ops">
            <button type="button" onClick={() => setSelectedCacheIds(activeCacheRows.map((task) => task.id))}>{t("全选缓存")}</button>
            <span>{t("缓存运行 ")}{silentCacheState.running || 0} / {silentCacheState.effectiveConcurrency || 1}</span>
            <button type="button" className="dl-side-ops-refresh" onClick={onRefreshSilentCaches} title={t("刷新缓存任务")} aria-label={t("刷新缓存任务")}><RefreshCw size={13} /></button>
          </div>
        )}
      </aside>
      <section className="dl-main">
        <header className="dl-head">
          <div className="dl-head-t">
            <h2>{t("下载中心")}</h2>
            <p>{t("手动下载与后台缓存合并为同一队列 · 按优先级顺序执行")}</p>
          </div>
          <div className="dl-head-actions">
            <button type="button" className="dl-ghost-btn" onClick={pauseAllManual} title={t("暂停全部进行中的手动下载")}><Pause size={14} />{t("全部暂停")}</button>
            <button type="button" className="dl-ghost-btn dl-ghost-btn--pri" onClick={retryAllManual} title={t("重试全部失败/已暂停的手动下载")}><RefreshCw size={14} />{t("全部重试")}</button>
          </div>
        </header>
        <div className="fn-chips download-tabs">
          {chips.map((chip) => (
            <button key={chip.key} className={cx("fn-chip", statusFilter === chip.key && "active")} onClick={() => setStatusFilter(chip.key)}>
              {chip.label}{chip.count ? ` ${chip.count}` : ""}
            </button>
          ))}
        </div>
        <div className="fn-chips dl-src-chips">
          {srcNav.map((nav) => <button key={nav.key} className={cx("fn-chip", srcFilter === nav.key && "active")} onClick={() => setSrcFilter(nav.key)}>{nav.label} {nav.count}</button>)}
        </div>
        {(bulkError || selectedCacheIds.length > 0) && <div className="dl-bulk-bar">
          <button type="button" className="icon-button" onClick={() => setSelectedCacheIds([])} disabled={!selectedCacheIds.length}>{t("清空选择")}</button>
          <button type="button" className="icon-button danger-button" onClick={cancelSelectedCache} disabled={!selectedCacheIds.length}>{t("取消选中缓存")}{selectedCacheIds.length ? ` (${selectedCacheIds.length})` : ""}</button>
        </div>}
        {bulkError && <p className="download-error">{bulkError}</p>}
        <div className="dl-rows">
          {visible.map((item) => {
            const progress = progressFor(item);
            const isCache = item.src === "cache";
            const canPlay = item.status === "completed" && item.kind === "video";
            const active = item.status !== "completed" && item.status !== "cancelled" && item.status !== "paused";
            const kind = item.kind || "video";
            const state = statusText[item.status] || item.status;
            const stateLabel = item.status === "downloading" || item.status === "running"
              ? t("下载中 · {p0}%", { p0: progress })
              : item.status === "error" ? t("失败 · {p0}", { p0: friendlyTaskError(item.error, item.status) }) : state;
            const stateCls = statusKind(item.status) === "downloading" ? "run" : statusKind(item.status) === "completed" ? "done" : statusKind(item.status) === "error" ? "err" : "wait";
            return (
              <article
                className={cx("dl-row", `is-${statusKind(item.status)}`)}
                key={`${item.src}:${item.id}`}
                draggable={isCache}
                onDragStart={isCache ? () => setDragId(item.id) : undefined}
                onDragOver={isCache ? (event) => event.preventDefault() : undefined}
                onDrop={isCache ? (event) => {
                  event.preventDefault();
                  if (dragId && dragId !== item.id) onSilentCacheControl?.({ reorder: { fromId: dragId, toId: item.id } });
                  setDragId("");
                } : undefined}
                onDragEnd={isCache ? () => setDragId("") : undefined}
                role={canPlay ? "button" : undefined}
                tabIndex={canPlay ? 0 : undefined}
                onClick={() => { if (canPlay) onPlay?.(item); }}
                onKeyDown={(event) => {
                  if ((event.key === "Enter" || event.key === " ") && canPlay) {
                    event.preventDefault();
                    onPlay?.(item);
                  }
                }}
              >
                {isCache && active && (
                  <input
                    className="dl-cache-check"
                    type="checkbox"
                    aria-label={t("选中缓存任务")}
                    checked={selectedSet.has(item.id)}
                    onChange={(event) => setSelectedCacheIds((ids) => {
                      const set = new Set(ids);
                      if (event.target.checked) set.add(item.id);
                      else set.delete(item.id);
                      return [...set];
                    })}
                    onClick={(event) => event.stopPropagation()}
                  />
                )}
                {isCache && <GripVertical size={13} className="dl-drag-handle" />}
                <span className={cx("dl-tile", `dl-tile--${kind}`)} aria-hidden="true">
                  {kind === "image" ? <Image size={16} /> : kind === "file" ? <FileText size={16} /> : <Play size={16} />}
                </span>
                <div className="dl-row-body">
                  <div className="dl-row-top">
                    <strong title={item.fileName || t("Telegram 媒体")}>{item.fileName || t("Telegram 媒体")}</strong>
                    <span className={cx("dl-src", isCache && "dl-src--cache")}>{isCache ? t("缓存") : t("手动")}</span>
                    <span className={cx("dl-state", `dl-state--${stateCls}`)}>{stateLabel}</span>
                  </div>
                  <div className="dl-row-bar"><i style={{ width: `${progress}%` }} /></div>
                </div>
                <div className="dl-row-meta">
                  {formatBytes(item.downloaded)} / {formatBytes(item.size)}{item.status === "downloading" || item.status === "running" ? ` · ${formatBytes(item.speedBps)}/s` : ""}
                </div>
                <div className="dl-row-acts" onClick={(event) => event.stopPropagation()}>
                  {canPlay && <button className="dl-act" title={t("播放")} onClick={() => onPlay(item)}><Play size={14} /></button>}
                  {isCache && (item.status === "paused" || item.status === "error") && <button className="dl-act" title={t("续传")} onClick={() => onStartSilentCache?.(item)}><Play size={14} /></button>}
                  {!isCache && item.status !== "downloading" && item.status !== "completed" && <button className="dl-act" title={t("开始")} onClick={() => onStart(item)}><Play size={14} /></button>}
                  {isCache && active && <button className="dl-act" title={t("取消缓存")} onClick={() => onCancelSilentCache?.(item)}><X size={14} /></button>}
                  {!isCache && item.status === "downloading" && <button className="dl-act" title={t("取消")} onClick={() => onCancel(item)}><X size={14} /></button>}
                  {!isCache && <button className="dl-act" title={t("清除记录")} onClick={() => onClear(item)}><X size={14} /></button>}
                  {!isCache && <button className="dl-act dl-act--danger" title={t("删除缓存文件")} onClick={() => onDelete(item)}><Trash2 size={14} /></button>}
                </div>
              </article>
            );
          })}
          {!visible.length && <div className="empty">{t("暂无进行中的任务——已完成的下载会自动转入资源库。")}</div>}
        </div>
      </section>
    </div>
  );
}

function PlaybackModal({ item, playerMode, onClose }) {
  const [failed, setFailed] = useState(false);
  if (!item) return null;
  const src = mediaUrl(item.accountId, item.peerId, item.messageId, true);
  const download = mediaUrl(item.accountId, item.peerId, item.messageId);
  return (
    <div className="modal-backdrop playback-backdrop">
      <div className="modal playback-modal" role="dialog" aria-modal="true" aria-label={t("视频播放")}>
        <button className="close" onClick={onClose} title={t("关闭")}><X size={18} /></button>
        <h2>{item.fileName || t("视频播放")}</h2>
        <div className="playback-stage">
          {playerMode === "local"
            ? <a className="video-load-button local-player-link" href={download}>{t("下载后用本地播放器打开")}</a>
            : <FeigramVideo src={src} onError={() => setFailed(true)} />}
          {failed ? <div className="video-fallback">{t("当前视频编码无法直接在线播放，请切换本地播放器模式或下载到本地播放。")}</div> : null}
        </div>
      </div>
    </div>
  );
}

/* 2.6.58：资料栏 1:1 对齐设计稿——头像居中 + 共享媒体网格（查看全部→资源库）
   + 文件列表（下载中心→下载视图）+ 自动缓存开关；去掉旧版 tab 筛选与分页 UI。
   2.6.60：自动缓存由「仅新视频」扩展为 视频/图片/文件 三类独立开关。 */
function ChatInfoPanel({ open, accountId, chat, details, loading, autoCacheKinds, autoCacheBusy, autoCacheResult, cachedKeys, onAutoCacheChange, onClose, onOpenMedia, onViewChange }) {
  if (!open || !chat) return null;
  const info = details || chat;
  const resources = info.files || [];
  const mediaTiles = resources.filter((file) => file.kind === "video" || file.kind === "image").slice(0, 6);
  const fileRows = resources.filter((file) => file.kind === "file" || file.kind === "video").slice(0, 5);
  const isCached = (file) => Boolean(cachedKeys?.has(`${chat.id}:${file.id}`));
  const membersLabel = info.participantsCount
    ? t("{p0} 位{p1}", { p0: info.participantsCount.toLocaleString("zh-CN"), p1: info.type === "channel" ? t("订阅者") : t("成员") })
    : info.username ? `@${info.username}` : info.type;
  return (
    <aside className="chat-info-panel info-v3">
      <div className="info-content" >
        <div className="info-head">
          <Avatar accountId={accountId} peerId={chat.id} label={info.title || chat.title} size={84} />
          <h3>{info.title || chat.title}</h3>
          <p>{membersLabel}{info.type === "channel" || info.type === "group" ? t(" · 已加入媒体索引") : ""}</p>
          <button className="icon-button info-close" onClick={onClose} title={t("关闭")}><X size={16} /></button>
        </div>
        {loading ? <div className="empty">{t("加载中")}</div> : <>
          <section className="info-sec">
            <div className="info-sec-head"><h4>{t("共享媒体")}</h4><button type="button" onClick={() => onViewChange?.("library")}>{t("查看全部")}</button></div>
            <div className="info-media-grid">
              {mediaTiles.map((file) => <button className="info-media-tile" type="button" key={`${file.id}-${file.fileName}`} onClick={() => onOpenMedia?.(file)} title={file.fileName}>
                {file.kind === "image"
                  ? <ImageMediaPreview accountId={accountId} chatId={chat.id} messageId={file.id} href={mediaUrl(accountId, chat.id, file.id, true)} label={file.fileName} compact />
                  : <>
                    <QueuedImage src={thumbnailMediaUrl(accountId, chat.id, file.id)} alt="" onError={(event) => { event.currentTarget.style.display = "none"; }} onLoad={() => prefetchThumbnailBlob(accountId, chat.id, file.id, thumbnailMediaUrl(accountId, chat.id, file.id))} />
                    <span className="info-tile-play"><Play size={16} /></span>
                    {!!file.duration && <b className="info-tile-dur">{formatDuration(file.duration)}</b>}
                  </>}
                {isCached(file) && <i className="info-tile-cached"><Check size={11} /></i>}
              </button>)}
              {!mediaTiles.length && <div className="empty">{t("暂无共享媒体")}</div>}
            </div>
          </section>
          <section className="info-sec">
            <div className="info-sec-head"><h4>{t("文件")}</h4><button type="button" onClick={() => onViewChange?.("downloads")}>{t("下载中心")}</button></div>
            {fileRows.map((file) => <button className="info-file-row" type="button" key={`${file.id}-${file.fileName}`} onClick={() => onOpenMedia?.(file)}>
              <span className={cx("info-file-ic", file.kind === "image" && "is-image")}>{file.kind === "image" ? <Image size={16} /> : file.kind === "video" ? <Play size={16} /> : <FileText size={16} />}</span>
              <span className="info-file-copy">
                <b>{file.fileName || t("消息 {p0}", { p0: file.id })}</b>
                <small>{isCached(file) ? t("已缓存 · ") : ""}{formatBytes(file.size)}</small>
              </span>
            </button>)}
            {!fileRows.length && <div className="empty">{t("暂无文件")}</div>}
          </section>
          <section className="info-sec">
            <div className="info-sec-head"><h4>{t("自动缓存")}</h4></div>
            {[["video", t("缓存此会话新视频")], ["image", t("缓存此会话新图片")], ["file", t("缓存此会话新文件")]].map(([kind, kindLabel]) => (
              <label className="info-autocache" key={kind}>
                <span>{kindLabel}</span>
                <input
                  type="checkbox"
                  checked={Boolean(autoCacheKinds?.[kind])}
                  disabled={autoCacheBusy}
                  onChange={(event) => onAutoCacheChange?.(kind, event.target.checked)}
                />
                <i className="info-switch" aria-hidden="true" />
              </label>
            ))}
            <small className="info-autocache-hint">{t("开启后，本会话新收到的对应类型媒体自动进入后台缓存；视频还支持向历史消息深度补扫。")}</small>
            {autoCacheResult && <p className="info-cache-result">{autoCacheResult}</p>}
          </section>
        </>}
      </div>
    </aside>
  );
}

/* 资源库（04 §6.6）：已缓存媒体卡片网格 + 筛选 Tabs */
/* R4.46：资源库纳入手动下载任务。此前 LibraryPage 只渲染 silentCaches（后台缓存），
   用户手动点下载的任务（downloads，Go 下载任务表）完成后再也找不到入口。
   两个列表可能包含同一媒体（手动+自动各建过任务），复用 mergeDownloads 按
   「账号:会话:文件名:大小」去重合并。
   2.6.58：资源库只收录「已完成」的媒体——未下载、缓存中的内容留在下载中心，
   完成后才出现在这里（与下载中心列表移除 completed 的策略互补）。 */
function libraryItems(downloads = [], silentCaches = []) {
  const merged = mergeDownloads([...downloads, ...silentCaches]);
  return merged.filter((task) => task.status === "completed");
}

function LibraryPage({ accountId, downloads = [], silentCaches = [], onPlay, onLocate }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const cached = libraryItems(downloads, silentCaches);
  const kinds = [
    { key: "all", label: t("全部媒体") },
    { key: "video", label: t("视频") },
    { key: "image", label: t("图片") },
    { key: "file", label: t("文件") }
  ];
  const countFor = (key) => key === "all" ? cached.length : cached.filter((task) => (task.kind || "video") === key).length;
  const byKind = filter === "all" ? cached : cached.filter((task) => (task.kind || "video") === filter);
  const visible = query.trim() ? byKind.filter((task) => (task.fileName || "").toLowerCase().includes(query.trim().toLowerCase())) : byKind;
  const kindLabel = (kind) => kind === "video" ? t("视频") : kind === "image" ? t("图片") : t("文件");
  return (
    <div className="dl-page lib-page">
      <aside className="dl-side">
        <label className="dl-search"><Search size={15} /><input placeholder={t("搜索已归档媒体")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <nav className="dl-side-nav" aria-label={t("媒体类型筛选")}>
          {kinds.map((kind) => <button key={kind.key} type="button" className={cx(filter === kind.key && "active")} onClick={() => setFilter(kind.key)}>
            {kind.key === "video" ? <Play size={16} /> : kind.key === "image" ? <Image size={16} /> : kind.key === "file" ? <FileText size={16} /> : <Library size={16} />}
            <span>{kind.label}</span>
            <b>{countFor(kind.key)}</b>
          </button>)}
        </nav>
        <div className="dl-side-note"><b>{t("自动归档")}</b><span>{t("下载或缓存完成的媒体会自动收录到这里")}</span></div>
      </aside>
      <section className="dl-main">
        <header className="dl-head">
          <div className="dl-head-t">
            <h2>{t("资源库")}</h2>
            <p>{t("下载与缓存完成的媒体自动归档在这里 · 共 ")}{cached.length}{t(" 项")}</p>
          </div>
        </header>
        <div className="fn-chips lib-chips">
          {kinds.map((kind) => <button key={kind.key} className={cx("fn-chip", filter === kind.key && "active")} onClick={() => setFilter(kind.key)}>{kind.label} {countFor(kind.key)}</button>)}
        </div>
        <div className="lib-grid">
          {visible.map((task) => {
            const kind = task.kind || "video";
            const state = task.status === "completed"
              ? { label: t("已缓存"), cls: "done" }
              : task.status === "error" ? { label: t("失败"), cls: "err" } : { label: t("缓存中"), cls: "run" };
            const canThumb = kind !== "file" && task.accountId && task.peerId && task.messageId;
            return (
              <button className="lib-tile" key={task.id} onClick={() => onPlay(task)} title={task.fileName || t("消息 {p0}", { p0: task.messageId })}>
                <span className={cx("lib-thumb", `lib-thumb--${kind}`)} aria-hidden="true">
                  {canThumb && <LibTileThumb accountId={task.accountId} peerId={task.peerId} messageId={task.messageId} />}
                  {!canThumb && (kind === "image" ? <Image size={22} className="lib-thumb-ic" /> : kind === "file" ? <FileText size={22} className="lib-thumb-ic" /> : <Play size={22} className="lib-thumb-ic" />)}
                  {canThumb && kind === "video" && <span className="lib-thumb-play"><Play size={15} /></span>}
                  <i className="lib-thumb-size">{formatBytes(task.size)}</i>
                </span>
                <span className="lib-tile-meta">
                  <span className="lib-tile-line">
                    <strong>{task.fileName || t("消息 {p0}", { p0: task.messageId })}</strong>
                    <b className={cx("lib-state", `lib-state--${state.cls}`)}>{state.label}</b>
                  </span>
                  <small>{kindLabel(kind)} · {formatBytes(task.size)} · {formatTime(task.updatedAt || task.createdAt)}</small>
                </span>
                {/* 2.6.66：定位来源会话——跳到对应群聊并滚动定位到该媒体消息。
                    瓦片本身是 <button>，这里用 span[role=button] 避免嵌套交互元素。 */}
                {canThumb && (
                  <span
                    className="lib-tile-locate"
                    role="button"
                    tabIndex={0}
                    title={t("跳转来源会话并定位该消息")}
                    aria-label={t("跳转来源会话并定位该消息")}
                    onClick={(event) => { event.stopPropagation(); onLocate(task); }}
                    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onLocate(task); } }}
                  >
                    <LocateFixed size={14} />
                  </span>
                )}
              </button>
            );
          })}
          {!visible.length && <div className="fn-card fn-empty" style={{ gridColumn: "1 / -1" }}>
            <Library size={28} />
            <h3>{filter === "all" ? t("资源库为空") : t("该分类下暂无资源")}</h3>
            <span>{t("下载或缓存完成的媒体会自动收录到这里")}</span>
          </div>}
        </div>
        {!accountId && <p className="lib-hint">{t("尚未选择 Telegram 账号，部分媒体可能无法打开。")}</p>}
      </section>
    </div>
  );
}

/* 2.6.60（借鉴 Telegram 桌面端 compose 区隔离 + Web A 记忆化思路）：
   输入框与搜索框各自持有本地状态——此前 draft/query 都挂在 App 顶层，
   每敲一个字会让整条消息流（数百个气泡 + 正则链接解析）与会话列表全量重渲染。 */
function Composer({ onSubmit }) {
  const [draft, setDraft] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const fieldRef = useRef(null);
  const emojiWrapRef = useRef(null);

  // 输入框自动增高（Telegram 风格），上限约 6 行。
  useEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  // emoji 弹层：点击面板外或按 Esc 关闭。
  useEffect(() => {
    if (!emojiOpen) return undefined;
    const onDown = (event) => { if (!emojiWrapRef.current?.contains(event.target)) setEmojiOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setEmojiOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [emojiOpen]);

  async function submit(event) {
    event?.preventDefault?.();
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    const ok = await onSubmit?.(text);
    if (!ok) setDraft(text); // 发送失败恢复草稿（原行为：错误时 draft 回填）
  }

  return (
    <form className="composer" onSubmit={submit}>
      <div className="composer-field">
        <textarea
          ref={fieldRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit(event);
            }
          }}
          placeholder={t("输入消息")}
          rows={1}
        />
        <div className="emoji-wrap" ref={emojiWrapRef}>
          <button type="button" className={cx("emoji-btn", emojiOpen && "active")} title={t("表情")} onClick={() => setEmojiOpen((value) => !value)}><Smile size={19} /></button>
          {emojiOpen && <div className="emoji-pop" role="menu">
            {["😀", "😂", "🥰", "😊", "😎", "🤔", "👍", "🙏", "🔥", "🎉", "❤️", "✅", "⭐", "🚀", "💯", "🤝", "😅", "😴"].map((emoji) => (
              <button key={emoji} type="button" onClick={() => { setDraft((value) => value + emoji); fieldRef.current?.focus(); }}>{emoji}</button>
            ))}
          </div>}
        </div>
      </div>
      <button className="primary" title={t("发送")}><Send size={18} /></button>
    </form>
  );
}

function ChatSearch({ onSearch, onClear }) {
  const [query, setQuery] = useState("");
  return (
    <form className="search" onSubmit={(event) => { event.preventDefault(); onSearch?.(query); }}>
      <Search size={17} />
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("搜索私聊、群组、频道")} />
      {query && <button type="button" title={t("清除搜索")} onClick={() => { setQuery(""); onClear?.(); }}><X size={16} /></button>}
      <button title={t("搜索")}><RefreshCw size={16} /></button>
    </form>
  );
}

/* 2.6.60：自动缓存设置升级为三类开关（video/image/file）。兼容旧布尔存储：
   true → { video: true }；三类全空 → null（视为未开启）。 */
function normalizeAutoCacheEntry(value) {
  if (value === true) return { video: true, image: false, file: false };
  if (value && typeof value === "object") {
    const entry = { video: Boolean(value.video), image: Boolean(value.image), file: Boolean(value.file) };
    return entry.video || entry.image || entry.file ? entry : null;
  }
  return null;
}

function App() {
  useLangSync(); // 2.6.74：语言切换时强制整页重渲染（t() 在渲染期读最新 lang）
  const [token, setTokenState] = useState(getToken());
  const [me, setMe] = useState(null);
  const [theme, setTheme] = useState(resolveInitialTheme);
  const [scheme, setScheme] = useState(resolveInitialScheme);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [chats, setChats] = useState([]);
  /* 未读外显：桌面端经 preload 桥设置 Dock/任务栏徽标；浏览器端写进标签页标题。
     window.feigramDesktop 仅在 Electron 沙箱 preload 里存在，Web/FPK 下为 no-op。 */
  const totalUnread = useMemo(() => chats.reduce((sum, chat) => sum + (chat.unreadCount || 0), 0), [chats]);
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Feigram` : "Feigram";
    window.feigramDesktop?.setBadge?.(totalUnread);
  }, [totalUnread]);
  const [folders, setFolders] = useState([]);
  const [appSettings, setAppSettings] = useState({
    notificationEnabled: true,
    notificationPreview: true,
    privacyOpenTelegramLinksInApp: true,
    privacyMediaPreview: true,
    messageShowSender: true,
    foldersEnabled: true,
    foldersShowArchived: false,
    foldersAutoSelectFirst: true,
    playerMode: "browser",
    windowCloseConfirm: false,
    idleLockEnabled: false,
    idleLockMinutes: "15"
  });
  // 2.6.68：fnOS 宿主内同步「关闭窗口前确认提示」（独立浏览器环境静默降级）。
  useEffect(() => {
    applyCloseConfirmation(Boolean(appSettings.windowCloseConfirm));
  }, [appSettings.windowCloseConfirm]);
  const [activeFolder, setActiveFolder] = useState("all");
  // 2.6.58：统一视图切换——切走时收起会话资料栏（emoji 面板已下沉到 Composer 内部管理）。
  const switchView = (next) => {
    setView(next);
    setChatInfoOpen(false);
  };
  const [activeChat, setActiveChat] = useState(null);
  // R4.53：当前会话键（account:peer）。selectChat 里同步更新，用于防止
  // 「先渲染缓存/网络回包」时用户已切走导致跨会话串数据。
  const activeChatKeyRef = useRef("");
  // R4.55①：会话列表加载去重（借鉴 tdesktop DialogsLoadState 单加载器）。
  // effect 依赖（accountId/socket/foldersEnabled）变化会重复触发 loadChats，
  // 2.6.32 实测同 key 并发两遍全量拉取；同 key 在途时直接复用同一 Promise。
  const chatsLoadRef = useRef(null);
  const [chatStack, setChatStack] = useState([]);
  const [messages, setMessages] = useState([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // 2.6.60：draft/query 下沉到 Composer/ChatSearch 组件本地状态（输入不再重渲染全页）。
  const [query, setQuery] = useState("");  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [lightbox, setLightbox] = useState(null); // 2.6.65：内置图片查看器 {src,label}
  const [externalLink, setExternalLink] = useState(""); // 2.6.66：外部链接应用内提示弹窗
  const [view, setView] = useState("chats");
  // 下载中心内部子标签：tasks=下载任务 / cache=后台缓存（R4.15 合并后由外部也能定位到缓存分区）
  const [downloadsTab, setDownloadsTab] = useState("tasks");
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [notifications, setNotifications] = useState("Notification" in window && Notification.permission === "granted");
  /* 通知权限三态：unsupported / default / granted / denied——设置页据此渲染申请入口，
     权限申请已从公告铃铛移到设置页（铃铛点击只管看公告，不再触发浏览器权限弹窗）。 */
  const [notificationPermission, setNotificationPermission] = useState(
    "Notification" in window ? Notification.permission : "unsupported"
  );
  const [announcements, setAnnouncements] = useState([]);
  const [about, setAbout] = useState({});
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [downloads, setDownloads] = useState([]);
  const [silentCaches, setSilentCaches] = useState([]);
  const [silentCacheState, setSilentCacheState] = useState({ enabled: true, rateLimitBps: 0, concurrency: 1, mode: "conservative" });
  const [chatInfoOpen, setChatInfoOpen] = useState(false);
  const [chatDetails, setChatDetails] = useState(null);
  const [chatDetailsLoading, setChatDetailsLoading] = useState(false);
  const [chatMediaLoadingMore, setChatMediaLoadingMore] = useState(false);
  // 2.6.60：autoCacheChats 升级为 { video, image, file } 三开关对象（兼容旧布尔值）。
  const [autoCacheChats, setAutoCacheChats] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("feigrame.autoCacheChats") || "{}");
      const next = {};
      for (const [key, value] of Object.entries(raw || {})) {
        const entry = normalizeAutoCacheEntry(value);
        if (entry) next[key] = entry;
      }
      return next;
    } catch {
      return {};
    }
  });
  const [autoCacheBusy, setAutoCacheBusy] = useState(false);
  // R4.59：后台缓存扫描结果持久显示在勾选框下方（toast 几秒即逝，用户错过就变成「没反应」）。
  const [autoCacheResult, setAutoCacheResult] = useState(null);
  // R4.60：提交改异步受理后，前端轮询状态接口取结果；ref 保存定时器与目标会话，
  // 切换会话/卸载时停止，防止旧会话的轮询结果串写到新会话。
  const autoCachePollRef = useRef(null);
  const autoCachePollKeyRef = useRef("");
  // R4.65：已提交/已缓存媒体的 key 集合（peerId:messageId），供群信息面板视频
  // 列表标 ✅——下载中/排队/已完成都算已提交；已取消/已清除的不算。
  const cachedMediaKeys = useMemo(() => {
    const keys = new Set();
    for (const task of mergeDownloads([...downloads, ...silentCaches])) {
      if (!["queued", "downloading", "running", "completed"].includes(task.status)) continue;
      if (task.peerId && task.messageId) keys.add(`${task.peerId}:${task.messageId}`);
    }
    return keys;
  }, [downloads, silentCaches]);
  const [playback, setPlayback] = useState(null);
  const [locked, setLocked] = useState(false);
  const socket = useSocket(token, locked);
  useEffect(() => {
    onIdleLock(() => setLocked(true));
    return () => onIdleLock(null);
  }, []);
  useIdleLock({
    enabled: Boolean(appSettings.idleLockEnabled) && !locked,
    minutes: appSettings.idleLockMinutes,
    locked,
    onLock: () => setLocked(true)
  });
  const messagesRef = useRef(null);
  const shouldScrollBottomRef = useRef(false);
  const pendingScrollRef = useRef(null);
  /* 2.6.60：状态镜像 refs——稳定回调（React.memo 消息气泡的前提）经 refs 读最新值，
     不再因闭包过期导致串数据（message:new handler 的 activeChat 陈旧闭包正是旧 bug）。 */
  const activeChatRef = useRef(null);
  const accountIdRef = useRef(accountId);
  const appSettingsRef = useRef(appSettings);
  const autoCacheChatsRef = useRef(autoCacheChats);
  const messagesListRef = useRef(messages);
  const downloadsRef = useRef(downloads);
  const silentCachesRef = useRef(silentCaches);
  const foldersRef = useRef(folders);
  const chatsRef = useRef(chats);
  const accountsRef = useRef(accounts);
  const activeFolderRef = useRef(activeFolder);
  const activeTaskCountRef = useRef(0);
  const selectChatRef = useRef(null);
  const reloadActiveRef = useRef(null);
  // 自动缓存提交去重（peerId:messageId），60s 后放开避免服务端重复建任务。
  const autoCacheInFlightRef = useRef(new Set());
  activeChatRef.current = activeChat;
  accountIdRef.current = accountId;
  appSettingsRef.current = appSettings;
  autoCacheChatsRef.current = autoCacheChats;
  messagesListRef.current = messages;
  downloadsRef.current = downloads;
  silentCachesRef.current = silentCaches;
  foldersRef.current = folders;
  chatsRef.current = chats;
  accountsRef.current = accounts;
  activeFolderRef.current = activeFolder;
  activeTaskCountRef.current =
    downloads.filter((item) => ["queued", "downloading", "running"].includes(item.status)).length +
    silentCaches.filter((item) => ["queued", "downloading", "running"].includes(item.status)).length;
  // 稳定回调经 ref 调用最新的普通函数实现（函数声明在组件作用域内提升，安全）。
  selectChatRef.current = selectChat;
  reloadActiveRef.current = reloadActiveMessages;
  const [highlightMessageId, setHighlightMessageId] = useState(0);
  const activeAccount = accounts.find((account) => account.id === accountId);
  const newestAnnouncementId = announcements[0]?.id || "";
  const unreadAnnouncement = newestAnnouncementId && localStorage.getItem("feigrame.lastAnnouncement") !== newestAnnouncementId;
  const messageItems = useMemo(() => buildMessageItems(messages), [messages]);
  // R4.19：文件夹过滤抽成纯函数。loadChats 自动选第一个会话时需要对**刚拉到的 list**
  // 过滤（setChats 的 state 尚未生效，visibleChats memo 是旧闭包），复用同一套规则。
  function filterChatsByFolder(list, folderId) {
    const folder = folders.find((item) => String(item.id) === String(folderId));
    if (!folder) return list;
    if (folder.chatIds?.length) {
      const ids = new Set(folder.chatIds);
      return list.filter((chat) => ids.has(chat.id));
    }
    const include = new Set([...(folder.includePeerIds || []), ...(folder.pinnedPeerIds || [])]);
    const exclude = new Set(folder.excludePeerIds || []);
    return list.filter((chat) => {
      if (exclude.has(chat.id)) return false;
      if ((chat.folderIds || []).some((id) => String(id) === String(folder.id))) return true;
      if (include.has(chat.id)) return true;
      const flags = folder.flags || {};
      if (chat.type === "group" && flags.groups) return true;
      if (chat.type === "channel" && flags.broadcasts) return true;
      if (chat.type === "private" && (flags.contacts || flags.nonContacts || flags.bots)) return true;
      return include.size === 0 && !flags.groups && !flags.broadcasts && !flags.contacts && !flags.nonContacts && !flags.bots;
    });
  }

  const visibleChats = useMemo(
    () => filterChatsByFolder(chats, activeFolder),
    [chats, folders, activeFolder],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.scheme = scheme;
  }, [scheme]);

  /* 无障碍（04 §11）：Esc 自顶向下关闭模态/抽屉 */
  useEffect(() => {
    if (!announcementOpen && !playback && !chatInfoOpen) return;
    const handler = (event) => {
      if (event.key !== "Escape") return;
      if (playback) setPlayback(null);
      else if (announcementOpen) setAnnouncementOpen(false);
      else if (chatInfoOpen) setChatInfoOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [announcementOpen, playback, chatInfoOpen]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    localStorage.setItem("feigrame.theme", next);
    setTheme(next);
  }

  function switchScheme(next) {
    if (next !== "A" && next !== "B") return;
    localStorage.setItem("feigrame.scheme", next);
    setScheme(next);
    notify(t("已切换到 {p0}方案", { p0: next === "B" ? t("B 青绿沉静") : t("A 飞牛蓝精炼") }));
  }

  function toggleScheme() {
    switchScheme(scheme === "B" ? "A" : "B");
  }

  useEffect(() => {
    if (!token) return;
    api("/api/me").then(setMe).catch(() => setTokenState(""));
    loadSettings();
    refreshAccounts();
    window.setTimeout(() => {
      loadAnnouncements();
      loadAbout();
      loadDownloads();
      loadSilentCaches();
    }, 400);
  }, [token]);

  useEffect(() => {
    if (!accountId) return;
    socket?.emit("account:join", accountId);
    loadChats();
    window.setTimeout(() => {
      if (appSettings.foldersEnabled) loadFolders();
      else {
        setFolders([]);
        setActiveFolder("all");
      }
    }, 250);
  }, [accountId, socket, appSettings.foldersEnabled]);

  useEffect(() => {
    if (!socket) return;
    /* 2.6.60 修复：handler 此前闭包捕获 activeChat/accountId/appSettings，
       effect 依赖不含它们——切会话后新消息仍按旧会话 id 写缓存（串数据）。
       现全部经 refs 读最新值；通知只在页面后台/失焦时弹（Telegram 行为：
       正在看这个会话时不再打扰）。 */
    const handler = ({ accountId: incomingAccount, message }) => {
      if (incomingAccount !== accountIdRef.current) return;
      const chat = activeChatRef.current;
      const stick = isNearBottom(messagesRef.current);
      if (notifications && appSettingsRef.current.notificationEnabled && !message.outgoing && message.text && (document.hidden || document.hasFocus?.() === false)) {
        new Notification(t("Feigram 新消息"), { body: appSettingsRef.current.notificationPreview ? message.text.slice(0, 120) : t("收到一条新消息") });
      }
      shouldScrollBottomRef.current = stick;
      setMessages((current) => {
        // R4.53：实时新消息也同步进本地缓存（保持缓存与最新窗口一致，幂等去重）。
        if (chat) saveMessages(accountIdRef.current, chat.id, [...current, message], false);
        return [...current, message];
      });
    };
    socket.on("message:new", handler);
    return () => socket.off("message:new", handler);
  }, [socket, notifications]);

  useEffect(() => {
    if (!socket) return;
    const update = (task) => {
      setDownloads((current) => {
        const index = current.findIndex((item) => item.id === task.id);
        if (index === -1) return mergeDownloads([task, ...current]);
        const next = [...current];
        next[index] = task;
        return mergeDownloads(next);
      });
    };
    const remove = ({ id }) => setDownloads((current) => current.filter((item) => item.id !== id));
    socket.on("download:update", update);
    socket.on("download:delete", remove);
    return () => {
      socket.off("download:update", update);
      socket.off("download:delete", remove);
    };
  }, [socket]);

  useEffect(() => {
    if (!socket) return;
    const update = (task) => {
      setSilentCaches((current) => {
        const index = current.findIndex((item) => item.id === task.id);
        const next = index === -1 ? [task, ...current] : current.map((item) => item.id === task.id ? task : item);
        return sortSilentCaches(next);
      });
    };
    const remove = ({ id }) => setSilentCaches((current) => current.filter((item) => item.id !== id));
    socket.on("silent-cache:update", update);
    socket.on("silent-cache:delete", remove);
    return () => {
      socket.off("silent-cache:update", update);
      socket.off("silent-cache:delete", remove);
    };
  }, [socket]);

  useEffect(() => {
    if (!socket) return;
    // R4.1：Go 侧自动健康检查/巡检导致状态变化时，刷新账号列表，
    // 用户无需手动刷新即可看到「检查中 → healthy」的跳转。
    const changed = (account) => {
      if (account?.accountId) refreshAccounts();
    };
    socket.on("native:account-changed", changed);
    return () => socket.off("native:account-changed", changed);
  }, [socket]);

  useEffect(() => {
    if (!socket) return;
    // R4.2：媒体源被自动升级到 Go 原生 MTProto 后，刷新下载器状态，
    // 设置页的「媒体源」与「传输层」下拉无需手动刷新即显示新值。
    const onTransport = () => loadDiagnostics();
    socket.on("native:transport-changed", onTransport);
    return () => socket.off("native:transport-changed", onTransport);
  }, [socket]);

  /* 2.6.60（借鉴 Telegram 自适应拉取节奏）：固定 3s 全速轮询改为自适应——
     有进行中任务 3s、空闲 20s、页面隐藏 30s；回到前台立即补拉一次。
     此前无任务也 3s 一轮，空闲时段白耗 CPU/服务端（且 socket 更新通道
     在 M4.1 后已不存在，轮询是唯一数据源，不能取消只能调节奏）。 */
  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let timer = null;
    const tick = async () => {
      timer = null;
      if (stopped) return;
      await Promise.all([loadDownloads(), loadSilentCaches()]);
      if (stopped) return;
      const idle = document.visibilityState !== "visible";
      timer = window.setTimeout(tick, idle ? 30000 : activeTaskCountRef.current > 0 ? 3000 : 20000);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && !timer && !stopped) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    timer = window.setTimeout(tick, 3000);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token]);

  /* 2.6.60：恢复「实时新消息」。M4.1 卸载 GramJS 后服务端 message:new 推送已无发射源，
     新消息此前只有重进会话才能看到。借鉴 Telegram「update gap 补拉」：对当前打开的
     会话按 ID 锚定做增量补拉（8s 间隔、页面可见时），按 id 去重合并进消息流；
     真正的新消息触发通知（仅后台/失焦）与自动缓存。 */
  useEffect(() => {
    if (!token || !accountId) return;
    let stopped = false;
    let timer = null;
    const tick = async () => {
      timer = null;
      if (stopped) return;
      const chat = activeChatRef.current;
      const accId = accountIdRef.current;
      if (chat && accId && document.visibilityState === "visible") {
        try {
          const list = await api(`/api/messages?account=${encodeURIComponent(accId)}&peer=${encodeURIComponent(chat.id)}&limit=30`, { timeoutMs: 20000 });
          if (stopped || activeChatKeyRef.current !== cacheKeyOf(accId, chat.id)) return;
          const current = messagesListRef.current;
          const known = new Set(current.map((item) => String(item.id)));
          const added = list.filter((item) => item.id !== undefined && item.id !== null && !known.has(String(item.id)));
          if (added.length) {
            const map = new Map(current.map((item) => [String(item.id), item]));
            for (const item of added) map.set(String(item.id), item);
            const merged = [...map.values()].sort((a, b) => Number(a.id) - Number(b.id));
            setMessages(merged);
            saveMessages(accId, chat.id, merged, false);
            if (isNearBottom(messagesRef.current)) shouldScrollBottomRef.current = true;
            if (document.hidden || document.hasFocus?.() === false) {
              const firstNew = added.find((item) => item.text && !item.outgoing);
              if (firstNew) new Notification(t("Feigram 新消息"), { body: appSettingsRef.current.notificationPreview ? firstNew.text.slice(0, 120) : t("收到一条新消息") });
            }
            autoCacheNewMessages(accId, chat.id, added);
          }
        } catch { /* 补拉失败静默，下一轮重试 */ }
      }
      if (!stopped) timer = window.setTimeout(tick, 8000);
    };
    timer = window.setTimeout(tick, 8000);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [token, accountId]);

  useEffect(() => {
    const element = messagesRef.current;
    if (!element || loadingOlder || !shouldScrollBottomRef.current) return;
    shouldScrollBottomRef.current = false;
    requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
    });
  }, [activeChat?.id, messages.length, loadingOlder]);

  useEffect(() => {
    const pending = pendingScrollRef.current;
    if (!pending || !activeChat) return;
    if (pending.chatId !== activeChat.id) return;
    const element = messagesRef.current;
    requestAnimationFrame(() => {
      if (!element) return;
      if (pending.messageId) {
        // 2.6.60：消息节点改用 data-mids 属性查找（配合 React.memo 移除 per-item ref 回调）。
        const node = messagesRef.current?.querySelector(`[data-mids~="${pending.messageId}"]`);
        if (node) {
          node.scrollIntoView({ block: "center" });
          setHighlightMessageId(Number(pending.messageId));
          window.clearTimeout(pendingScrollRef.highlightTimer);
          pendingScrollRef.highlightTimer = window.setTimeout(() => setHighlightMessageId(0), 2400);
          pendingScrollRef.current = null;
          return;
        }
        return;
      }
      if (Number.isFinite(pending.scrollTop)) element.scrollTop = pending.scrollTop;
      pendingScrollRef.current = null;
    });
  }, [activeChat?.id, messages.length]);

  function isNearBottom(element) {
    if (!element) return true;
    return element.scrollHeight - element.scrollTop - element.clientHeight < 96;
  }

  async function refreshAccounts(preferFirst = false) {
    setError("");
    const list = await api("/api/accounts").catch((err) => { setError(err.message); return []; });
    setAccounts(list);
    if ((preferFirst || !accountId) && list.length) {
      // 默认选「已就绪」的账号而不是列表第一条：列表里可能残留
      // 登录失败/已过期的旧账号，选到它会让整个聊天页报「尚未就绪」。
      const ready = list.find((account) => account.connected || account.goReady);
      setAccountId((ready || list[0]).id);
    }
    if (!list.length) setAccountId("");
  }

  async function loadChats(nextQuery = query) {
    if (!accountId) return;
    // R4.55①：同账号同查询词的在途请求直接复用（effect 因 socket/设置项
    // 变化重跑时不再并发二遍全量拉取）。
    const dedupeKey = `${accountId}|${nextQuery}`;
    if (chatsLoadRef.current?.key === dedupeKey) return chatsLoadRef.current.promise;
    const promise = (async () => {
      setBusy(true);
      setError("");
      try {
        // R4.55②：会话列表缓存秒开（借鉴 TDLib「先读本地库、再连网补增量」）。
        // 首次打开（列表还是空的）先渲染上次缓存的列表，网络刷新后覆盖；
        // 手动刷新/搜索（chats 已有内容或 nextQuery 非空）不套缓存。
        if (!nextQuery && !chats.length) {
          const cachedList = await cachedChats(accountId);
          if (cachedList?.length) setChats(cachedList);
        }
        const includeArchived = appSettings.foldersShowArchived ? 1 : 0;
        // R4.52：会话列表上限放开到 2000 后分页页数更多，加 80s 前端超时兜底（与 R4.51 防卡死一致）。
        const list = await api(`/api/chats?account=${encodeURIComponent(accountId)}&query=${encodeURIComponent(nextQuery)}&includeArchived=${includeArchived}`, { timeoutMs: 80000 });
        setChats(list);
        // R4.53：仅在无搜索词时回写缓存——搜索结果是过滤子集，覆盖会污染兜底数据。
        if (!nextQuery) saveChats(accountId, list);
        if (appSettings.foldersAutoSelectFirst && !activeChat) {
          // R4.19 修复「visible is not defined」：R4.0a 重构归档过滤时删掉了局部变量
          // visible，却留下 visible[0] 引用——开启「自动选第一个会话」的账号一进会话页
          // 就抛 ReferenceError，被 catch 顶成「加载失败」错误卡（会话实际已拉到）。
          // 现按当前文件夹对新 list 过滤后取第一个（state 闭包未更新，不能用 visibleChats）。
          const firstVisible = filterChatsByFolder(list, activeFolder)[0];
          if (firstVisible) selectChat(firstVisible);
        }
      } catch (err) {
        const message = String(err.message || "");
        // 当前账号未就绪（failed/needs-relogin）时不要把整个会话页顶成报错卡：
        // 自动切到第一个就绪账号（accountId 变化会触发 effect 重新加载）。
        if (message.includes(t("尚未就绪"))) {
          const fallback = accounts.find((account) => account.id !== accountId && (account.connected || account.goReady));
          if (fallback) {
            setAccountId(fallback.id);
            showToast(t("当前账号未就绪，已自动切换到 {p0}", { p0: fallback.displayName || fallback.phone || fallback.id }));
            return;
          }
        }
        // R4.53：网络失败时兜底显示上次缓存的会话列表（若有），不再整页顶成报错卡。
        const cachedList = await cachedChats(accountId);
        if (cachedList?.length) {
          setChats(cachedList);
          notify(t("网络异常，已显示本地缓存的会话列表：{p0}", { p0: message }));
          return;
        }
        setError(message);
      } finally {
        setBusy(false);
      }
    })();
    chatsLoadRef.current = { key: dedupeKey, promise };
    try {
      await promise;
    } finally {
      if (chatsLoadRef.current?.promise === promise) chatsLoadRef.current = null;
    }
  }

  async function loadFolders() {
    if (!accountId) return;
    const list = await api(`/api/folders?account=${encodeURIComponent(accountId)}`).catch(() => []);
    setFolders(list);
    setActiveFolder("all");
  }

  async function selectChat(chat, options = {}) {
    setActiveChat(chat);
    // R4.53：同步记录目标会话键，缓存秒开与网络回包都以此判断「是否仍是当前会话」。
    const chatCacheKey = cacheKeyOf(accountId, chat.id);
    activeChatKeyRef.current = chatCacheKey;
    setChatInfoOpen(false);
    setChatDetails(null);
    setAutoCacheResult(null);
    stopAutoCachePolling();
    const targetMessageId = Number(options.messageId || 0);
    if (targetMessageId) {
      shouldScrollBottomRef.current = false;
      pendingScrollRef.current = { chatId: chat.id, messageId: targetMessageId };
    } else if (Number.isFinite(options.restoreScrollTop)) {
      shouldScrollBottomRef.current = false;
      pendingScrollRef.current = { chatId: chat.id, scrollTop: options.restoreScrollTop };
    } else {
      shouldScrollBottomRef.current = true;
      pendingScrollRef.current = null;
    }
    setBusy(true);
    setLoadingOlder(false);
    // R4.53：普通打开时先用本地缓存秒开（跳转定位/恢复滚动位置的场景不套缓存，
    // 避免缓存先渲染干扰滚动定位），网络回包后覆盖界面并回写缓存。
    let renderedFromCache = false;
    if (!targetMessageId && !Number.isFinite(options.restoreScrollTop)) {
      const cached = await cachedMessages(accountId, chat.id);
      if (cached && activeChatKeyRef.current === chatCacheKey) {
        renderedFromCache = true;
        setMessages(cached.items);
        setHasOlder(!cached.reachedEnd);
        setBusy(false);
      }
    }
    try {
      const around = targetMessageId ? `&around=${encodeURIComponent(targetMessageId)}` : "";
      const list = await api(`/api/messages?account=${encodeURIComponent(accountId)}&peer=${encodeURIComponent(chat.id)}&limit=80${around}`, { timeoutMs: 80000 });
      if (activeChatKeyRef.current !== chatCacheKey) return;
      setMessages(list);
      setHasOlder(list.length >= 80);
      saveMessages(accountId, chat.id, list, false);
      if (targetMessageId && !list.some((message) => Number(message.id) === targetMessageId)) {
        pendingScrollRef.current = null;
        notify(t("你要访问的内容已被删除"));
      }
    } catch (err) {
      if (activeChatKeyRef.current !== chatCacheKey) return;
      // R4.53：缓存已渲染时网络失败只轻提示，不把整个会话页顶成报错卡。
      if (renderedFromCache) notify(t("刷新失败，正在显示本地缓存：{p0}", { p0: err.message }));
      else setError(err.message);
    } finally {
      if (activeChatKeyRef.current === chatCacheKey) setBusy(false);
    }
  }

  async function returnToPreviousChat() {
    const previous = chatStack[chatStack.length - 1];
    if (!previous) return;
    setChatStack((current) => current.slice(0, -1));
    await selectChat(previous.chat || previous, { restoreScrollTop: previous.scrollTop });
  }

  // V3.0：打开会话即静默拉取群信息（SWR），会话头副标题直接显示成员数，无需先打开信息面板。
  const headDetailsKeyRef = useRef("");
  useEffect(() => {
    if (!accountId || !activeChat) return;
    const key = `${accountId}:${activeChat.id}`;
    if (headDetailsKeyRef.current === key) return;
    headDetailsKeyRef.current = key;
    let stale = false;
    (async () => {
      const cached = await cachedChatDetails(accountId, activeChat.id);
      if (!stale && cached && headDetailsKeyRef.current === key) setChatDetails(cached.info);
      try {
        const info = await api(`/api/chats/${encodeURIComponent(accountId)}/${encodeURIComponent(activeChat.id)}/details`, { timeoutMs: 80000 });
        if (!stale && headDetailsKeyRef.current === key) {
          setChatDetails(info);
          saveChatDetails(accountId, activeChat.id, info);
        }
      } catch { /* 副标题回落 type 展示，不打断会话 */ }
    })();
    return () => { stale = true; };
  }, [accountId, activeChat?.id]);

  async function openChatInfo() {
    if (!activeChat) return;
    setChatInfoOpen(true);
    setChatMediaLoadingMore(false);
    // R4.66：群组信息也走本地缓存（SWR）——先缓存秒显（成员数/媒体统计/最近资源），
    // 网络刷新后覆盖界面并回写；刷新失败时已显示缓存只轻提示，不再白等报错。
    const infoChatKey = cacheKeyOf(accountId, activeChat.id);
    const cached = await cachedChatDetails(accountId, activeChat.id);
    let renderedFromCache = false;
    if (cached && activeChatKeyRef.current === infoChatKey) {
      renderedFromCache = true;
      setChatDetails(cached.info);
      setChatDetailsLoading(false);
    } else {
      setChatDetailsLoading(true);
    }
    try {
      const info = await api(`/api/chats/${encodeURIComponent(accountId)}/${encodeURIComponent(activeChat.id)}/details`, { timeoutMs: 80000 });
      if (activeChatKeyRef.current !== infoChatKey) return;
      setChatDetails(info);
      saveChatDetails(accountId, activeChat.id, info);
    } catch (err) {
      if (activeChatKeyRef.current !== infoChatKey) return;
      notify(renderedFromCache ? t("刷新失败，正在显示本地缓存：{p0}", { p0: err.message }) : err.message);
    } finally {
      if (activeChatKeyRef.current === infoChatKey) setChatDetailsLoading(false);
    }
  }

  async function loadMoreChatMedia() {
    if (!activeChat || !chatDetails?.hasMoreMedia || chatMediaLoadingMore) return;
    setChatMediaLoadingMore(true);
    try {
      const before = chatDetails.nextMediaBefore || 0;
      const page = await api(`/api/chats/${encodeURIComponent(accountId)}/${encodeURIComponent(activeChat.id)}/media?before=${encodeURIComponent(before)}&limit=30`, { timeoutMs: 80000 });
      let merged = null;
      setChatDetails((current) => {
        if (!current) return current;
        const seen = new Set((current.files || []).map((file) => String(file.id)));
        const files = [
          ...(current.files || []),
          ...(page.files || []).filter((file) => !seen.has(String(file.id)))
        ];
        merged = {
          ...current,
          files,
          nextMediaBefore: page.nextBefore || current.nextMediaBefore,
          hasMoreMedia: Boolean(page.hasMore)
        };
        return merged;
      });
      // R4.66：分页合并结果同步回写群信息缓存，下次秒显即含已加载的媒体。
      if (merged) saveChatDetails(accountId, activeChat.id, merged);
    } catch (err) {
      notify(err.message);
    } finally {
      setChatMediaLoadingMore(false);
    }
  }

  function playDownload(item) {
    if (!item || item.kind !== "video") return;
    setPlayback(item);
  }

  function openLibraryItem(task) {
    if (!task?.accountId || !task?.peerId) {
      notify(t("该缓存任务缺少来源账号信息，无法打开"));
      return;
    }
    const item = {
      accountId: task.accountId,
      peerId: task.peerId,
      messageId: task.messageId,
      fileName: task.fileName,
      kind: task.kind || "video"
    };
    if (item.kind === "video") {
      setPlayback(item);
      return;
    }
    if (item.kind === "image") {
      // 2.6.66：资源库图片改内置查看器，不再 window.open 跳浏览器。
      openLightbox({ src: mediaUrl(task.accountId, task.peerId, task.messageId, true), label: task.fileName || t("图片") });
      return;
    }
    // 文件：同源 <a download> 直接触发浏览器下载（不弹新窗口，fnOS 不拦截）。
    triggerDownload(mediaUrl(task.accountId, task.peerId, task.messageId), task.fileName);
  }

  function openInfoMedia(file) {
    if (!activeChat || !file) return;
    const item = {
      ...file,
      accountId,
      peerId: activeChat.id,
      messageId: file.id
    };
    if (file.kind === "video") {
      setPlayback(item);
    } else if (file.kind === "image") {
      openLightbox({ src: mediaUrl(accountId, activeChat.id, file.id, true), label: file.name || t("图片") });
    } else {
      triggerDownload(mediaUrl(accountId, activeChat.id, file.id), file.name);
    }
  }

  // R4.60：把扫描统计翻译成用户文案（原 R4.57 逻辑，供轮询完成后复用）。
  // R4.67：扫描改深度翻页（最多 15 页 ≈ 3000 条），文案带翻页深度；
  // 达单次上限或未扫到尽头时提示「重新勾选可继续向更早补齐」。
  function describeAutoCacheResult(result) {
    const depth = t("扫描 {p0} 页共 {p1} 条消息{p2}", { p0: result.pages ?? "?", p1: result.scanned ?? "?", p2: result.reachedEnd ? t("（已到历史尽头）") : "" });
    let text;
    if (result.queued > 0) {
      const extra = [];
      if (result.duplicates) extra.push(t("{p0} 个已在队列", { p0: result.duplicates }));
      if (result.cancelled) extra.push(t("{p0} 个已取消、不再自动提交", { p0: result.cancelled }));
      if (result.failed) extra.push(t("{p0} 个失败", { p0: result.failed }));
      if (result.capped) extra.push(t("已达单次上限 100，重新勾选可继续向更早的视频补齐"));
      else if (!result.reachedEnd) extra.push(t("重新勾选可继续向更早的视频补齐"));
      text = t("已提交 {p0} 个后台视频缓存任务（{p1}{p2}）", { p0: result.queued, p1: depth, p2: extra.length ? `，${extra.join("，")}` : "" });
    } else {
      const reason = result.failed
        ? t("{p0} 个入队失败", { p0: result.failed })
        : result.cancelled
          ? t("{p0} 个已取消、不再自动提交", { p0: result.cancelled })
          : result.duplicates
            ? t("{p0} 个已在队列，无需重复提交", { p0: result.duplicates })
            : t("扫描范围内没有大于 100MB 的未提交视频");
      const tail = !result.reachedEnd ? t("；重新勾选可继续向更早的视频补齐") : "";
      text = t("{p0}，未新增缓存任务：{p1}{p2}", { p0: depth, p1: reason, p2: tail });
    }
    return text;
  }

  function stopAutoCachePolling() {
    if (autoCachePollRef.current) {
      clearInterval(autoCachePollRef.current);
      autoCachePollRef.current = null;
    }
    autoCachePollKeyRef.current = "";
  }

  // R4.60：轮询后台扫描状态直到 done/error；切会话（key 变化）即停，防止串写。
  function startAutoCachePolling(accId, chatId) {
    stopAutoCachePolling();
    const key = `${accId}:${chatId}`;
    autoCachePollKeyRef.current = key;
    // 15 分钟兜底：超时后停止轮询但后台扫描仍在跑，提示去缓存列表确认。
    const deadline = Date.now() + 15 * 60 * 1000;
    // 2.6.60：回滚只移除 video 位（设置已是三类开关对象），不再整键删除。
    const rollbackCheckbox = () => {
      setAutoCacheChats((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev)) {
          if (k === key) {
            const entry = { ...(normalizeAutoCacheEntry(v) || {}) };
            delete entry.video;
            if (entry.image || entry.file) next[k] = entry;
            continue;
          }
          next[k] = v;
        }
        try { localStorage.setItem("feigrame.autoCacheChats", JSON.stringify(next)); } catch {}
        return next;
      });
    };
    autoCachePollRef.current = setInterval(async () => {
      if (autoCachePollKeyRef.current !== key) {
        stopAutoCachePolling();
        return;
      }
      try {
        const state = await api(`/api/chats/${encodeURIComponent(accId)}/${encodeURIComponent(chatId)}/cache-large-videos`, { timeoutMs: 20000 });
        if (autoCachePollKeyRef.current !== key) return;
        if (state.status === "done") {
          const text = describeAutoCacheResult(state.result || {});
          stopAutoCachePolling();
          setAutoCacheResult(text);
          notify(text);
        } else if (state.status === "error") {
          const text = t("提交失败：{p0}（可取消勾选后重新勾选重试）", { p0: state.error || t("未知错误") });
          stopAutoCachePolling();
          setAutoCacheResult(text);
          notify(text);
          rollbackCheckbox();
        } else if (state.status === "none") {
          const text = t("后台扫描已中断（应用重启），请重新勾选提交");
          stopAutoCachePolling();
          setAutoCacheResult(text);
          rollbackCheckbox();
        } else if (Date.now() > deadline) {
          const text = t("后台扫描耗时较长，仍在进行中；可稍后在缓存列表查看结果");
          stopAutoCachePolling();
          setAutoCacheResult(text);
        }
      } catch {
        // 单次轮询失败（网络抖动）不终止轮询，直到兜底时限。
        if (Date.now() > deadline && autoCachePollKeyRef.current === key) {
          const text = t("后台扫描状态查询超时，可稍后在缓存列表查看结果");
          stopAutoCachePolling();
          setAutoCacheResult(text);
        }
      }
    }, 2500);
  }

  /* ===== 2.6.60：图片/文件自动缓存（客户端扫描 + 新消息即时缓存） ===== */

  function currentAutoCacheEntryFor(accId, chatId) {
    return normalizeAutoCacheEntry(autoCacheChatsRef.current[`${accId}:${chatId}`]);
  }

  // 2.6.72：关闭某类缓存开关时，取消该会话该类型仍在排队/下载中的隐身缓存任务
  // （hidden=true，自动缓存专用——手动任务没有 hidden 标记，不会误伤）。
  // 只发取消请求 + 本地移除；已完成的任务照常保留并进资源库。
  function cancelPendingHiddenCaches(accId, chatId, kind) {
    const pending = mergeDownloads(downloadsRef.current).filter((item) =>
      item.hidden &&
      String(item.peerId) === String(chatId) &&
      item.kind === kind &&
      ["queued", "downloading"].includes(item.status)
    );
    for (const task of pending) {
      api(`/api/downloads/${encodeURIComponent(task.id)}/cancel`, { method: "POST" }).catch(() => {});
    }
    if (pending.length) {
      const ids = new Set(pending.map((item) => item.id));
      setDownloads((current) => current.filter((item) => !ids.has(item.id)));
    }
  }

  // 提交单条媒体缓存任务（服务端按 id/dedupKey 幂等去重）。
  function submitCacheTask(accId, chatId, message) {    const dedupe = `${chatId}:${message.id}`;
    if (autoCacheInFlightRef.current.has(dedupe)) return Promise.resolve("duplicate");
    autoCacheInFlightRef.current.add(dedupe);
    // 2.6.71：图片/文件自动缓存「隐身」——照常下载写本地、完成后进资源库，
    // 但不进入下载中心列表（手动缓存/手动下载仍正常展示，「手动除外」）。
    const hidden = message.media?.kind === "image" || message.media?.kind === "file";
    return api(`/api/media/${encodeURIComponent(accId)}/${encodeURIComponent(chatId)}/${message.id}/cache`, { method: "POST", timeoutMs: 60000, body: JSON.stringify({ hidden }) })
      .then((result) => {
        if (result?.id) setDownloads((current) => mergeDownloads([result, ...current.filter((item) => item.id !== result.id)]));
        return "queued";
      })
      .catch(() => "failed")
      .finally(() => {
        window.setTimeout(() => autoCacheInFlightRef.current.delete(dedupe), 60000);
      });
  }

  // 新消息到达（增量补拉/推送）时按会话开关自动提交缓存。
  function autoCacheNewMessages(accId, chatId, added) {
    const entry = currentAutoCacheEntryFor(accId, chatId);
    if (!entry) return;
    const kinds = ["video", "image", "file"].filter((kind) => entry[kind]);
    if (!kinds.length) return;
    for (const message of added) {
      if (message.outgoing || !message.media) continue;
      if (!kinds.includes(message.media.kind)) continue;
      submitCacheTask(accId, chatId, message);
    }
  }

  // 图片/文件历史补扫：/api/messages before 游标深翻页（≤20 页）+ 并发 3 提交（≤100 条）。
  // 服务端 /media/:id/cache 对图片/文档同样有效（startGoDownloadTask 按 mediaKind 分流）。
  async function scanAndQueueChatMedia(accId, chatId, kinds) {
    const PAGE_SIZE = 100;
    const MAX_PAGES = 20;
    const SUBMIT_CAP = 100;
    const known = new Set();
    for (const task of [...downloadsRef.current, ...silentCachesRef.current]) {
      if (["queued", "downloading", "running", "completed"].includes(task.status)) {
        known.add(`${task.peerId}:${task.messageId}`);
      }
    }
    const labels = { video: t("视频"), image: t("图片"), file: t("文件") };
    const kindText = kinds.map((kind) => labels[kind] || kind).join("/");
    let before = 0;
    let pages = 0;
    let scanned = 0;
    let queued = 0;
    let failed = 0;
    let reachedEnd = false;
    while (pages < MAX_PAGES && queued < SUBMIT_CAP) {
      let list = [];
      try {
        list = await api(`/api/messages?account=${encodeURIComponent(accId)}&peer=${encodeURIComponent(chatId)}&limit=${PAGE_SIZE}${before ? `&before=${encodeURIComponent(before)}` : ""}`, { timeoutMs: 80000 });
      } catch (err) {
        if (!pages) throw err; // 首页失败直接报错给用户
        break;
      }
      if (!list.length) {
        reachedEnd = true;
        break;
      }
      pages += 1;
      scanned += list.length;
      const matches = list.filter((m) => !m.outgoing && m.media && kinds.includes(m.media.kind));
      before = Math.min(...list.map((m) => Number(m.id)).filter(Boolean));
      if (!Number.isFinite(before) || !before) break;
      const pool = [...matches];
      while (pool.length && queued < SUBMIT_CAP) {
        const batch = pool.splice(0, 3);
        const results = await Promise.all(batch.map(async (m) => {
          if (known.has(`${chatId}:${m.id}`)) return "duplicate";
          return submitCacheTask(accId, chatId, m);
        }));
        for (const result of results) {
          if (result === "queued") queued += 1;
          else if (result === "failed") failed += 1;
        }
      }
      if (queued >= SUBMIT_CAP) break;
    }
    const parts = [t("扫描 {p0} 页共 {p1} 条消息{p2}", { p0: pages, p1: scanned, p2: reachedEnd ? t("（已到历史尽头）") : "" }), t("已提交 {p0} 个{p1}缓存任务", { p0: queued, p1: kindText })];
    if (failed) parts.push(t("{p0} 个失败", { p0: failed }));
    if (queued >= SUBMIT_CAP) parts.push(t("已达单次上限 100，重新开关可继续补齐"));
    else if (!reachedEnd) parts.push(t("重新开关可继续向更早补齐"));
    return parts.join("，");
  }

  // 2.6.60：setChatAutoCache 升级为 (kind, enabled)——video 走服务端深度扫描，
  // image/file 走客户端扫描 + 新消息即时缓存。
  async function setChatAutoCache(kind, enabled) {
    if (!activeChat || !["video", "image", "file"].includes(kind)) return;
    const accId = accountId;
    const chatId = activeChat.id;
    const key = `${accId}:${chatId}`;
    const entry = { ...(normalizeAutoCacheEntry(autoCacheChats[key]) || { video: false, image: false, file: false }) };
    entry[kind] = enabled;
    if (!enabled) delete entry[kind];
    const next = { ...autoCacheChats };
    if (entry.video || entry.image || entry.file) next[key] = entry;
    else delete next[key];
    setAutoCacheChats(next);
    localStorage.setItem("feigrame.autoCacheChats", JSON.stringify(next));
    if (!enabled) {
      if (kind === "video" && !entry.video) stopAutoCachePolling();
      // 2.6.72：开关关闭即停——该会话该类型仍在排队/下载中的「静默缓存」隐身任务
      // （含此前开启期间遗留的）立即取消，保证「开关没开 = 不缓存」；
      // 手动下载/手动缓存任务不受影响。
      cancelPendingHiddenCaches(accId, chatId, kind);
      setAutoCacheResult(null);
      return;
    }
    setAutoCacheBusy(true);
    setAutoCacheResult(null);
    try {
      if (kind === "video") {
      // R4.60：提交只受理（秒回），扫描在 Node 后台执行——代理差时不再顶穿
      // 前端超时；结果/失败原因由轮询显示在勾选框下方。
      // R4.66：优先走 WebSocket 受理——受理本身同步秒回，但大群信息面板打开时
      // 浏览器同源 6 连接被媒体缩略图占满，HTTP POST 在浏览器内排队可超 30s
      // （2.6.43 实测仍报「请求超时」）；socket 长连接不受连接池限制。断连时回退 HTTP。
      const submit = await (async () => {
        if (socket?.connected) {
          return await new Promise((resolve) => {
            socket.timeout(15000).emit("cache-large-videos:start", { account: accId, peer: chatId }, (err, reply) => {
              if (err) resolve({ ok: false, error: err?.message || t("连接超时") });
              else if (reply?.ok) resolve({ ok: true });
              else resolve({ ok: false, error: reply?.error || t("受理失败") });
            });
          });
        }
        try {
          await api(`/api/chats/${encodeURIComponent(accId)}/${encodeURIComponent(chatId)}/cache-large-videos`, { method: "POST", timeoutMs: 30000 });
          return { ok: true };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      })();
      if (!submit.ok) throw new Error(submit.error);
      setAutoCacheResult(t("已开始后台扫描本群视频（深度翻页，较久，结果出来后显示在这里）…"));
      startAutoCachePolling(accId, chatId);
      } else {
        const kinds = ["image", "file"].filter((k) => (next[key]?.[k] || k === kind));
        const text = await scanAndQueueChatMedia(accId, chatId, kinds.length ? kinds : [kind]);
        setAutoCacheResult(text);
        notify(text);
      }
    } catch (err) {
      setAutoCacheResult(t("提交失败：{p0}", { p0: err.message }));
      notify(err.message);
      // 回滚仅当前 kind，不影响该会话已开启的其他类型。
      const rolled = { ...autoCacheChatsRef.current };
      const rolledEntry = { ...(normalizeAutoCacheEntry(rolled[key]) || {}) };
      delete rolledEntry[kind];
      if (rolledEntry.video || rolledEntry.image || rolledEntry.file) rolled[key] = rolledEntry;
      else delete rolled[key];
      try { localStorage.setItem("feigrame.autoCacheChats", JSON.stringify(rolled)); } catch {}
      setAutoCacheChats(rolled);
      if (kind === "video") stopAutoCachePolling();
    } finally {
      setAutoCacheBusy(false);
    }
  }

  // R4.60：组件卸载时停止后台扫描状态轮询，防泄漏。
  useEffect(() => () => stopAutoCachePolling(), []);

  async function reloadActiveMessages() {
    if (!activeChat) return;
    const element = messagesRef.current;
    const top = element?.scrollTop || 0;
    const list = await api(`/api/messages?account=${encodeURIComponent(accountId)}&peer=${encodeURIComponent(activeChat.id)}&limit=80`, { timeoutMs: 80000 });
    setMessages(list);
    setHasOlder(list.length >= 80);
    // R4.53：刷新结果回写本地缓存。
    saveMessages(accountId, activeChat.id, list, false);
    requestAnimationFrame(() => {
      if (element) element.scrollTop = top;
    });
  }

  async function loadOlderMessages() {
    if (!activeChat || !messages.length) return;
    const firstId = messages[0].id;
    const element = messagesRef.current;
    const previousHeight = element?.scrollHeight || 0;
    setLoadingOlder(true);
    setError("");
    try {
      const older = await api(`/api/messages?account=${encodeURIComponent(accountId)}&peer=${encodeURIComponent(activeChat.id)}&limit=80&before=${encodeURIComponent(firstId)}`, { timeoutMs: 80000 });
      // R4.51：空页说明已到历史尽头，收起按钮而不是反复可点。
      if (!older.length) {
        setHasOlder(false);
        // R4.53：已到历史尽头，缓存里记录 reachedEnd，下次秒开时不再显示「加载更早消息」。
        saveMessages(accountId, activeChat.id, messages, true);
        notify(t("没有更早的消息了"));
        return;
      }
      setMessages((current) => {
        // R4.53：合并结果回写本地缓存（saveMessages 内部按 id 去重，重复调用幂等）。
        saveMessages(accountId, activeChat.id, [...older, ...current], false);
        return [...older, ...current];
      });
      setHasOlder(older.length >= 80);
      requestAnimationFrame(() => {
        if (element) element.scrollTop = element.scrollHeight - previousHeight;
      });
    } catch (err) {
      // R4.51：失败必须即时反馈（此前只写顶部 inline error，按钮还可能被误认为卡死）。
      setError(err.message);
      notify(t("加载更早消息失败：{p0}", { p0: err.message }));
    } finally {
      setLoadingOlder(false);
    }
  }

  // 2.6.60：notify 与消息气泡回调全部 useCallback 化（配合 React.memo 消除连锁重渲染）。
  const notify = useCallback((message) => {
    setToast(message);
    window.clearTimeout(notify.timer);
    notify.timer = window.setTimeout(() => setToast(""), 4200);
  }, []);

  // 下载任务查找：经 downloadsRef 读最新列表，引用稳定不破坏气泡 memo。
  const getTaskFor = useCallback((accId, chatId, messageId) => downloadsRef.current.find((task) => (
    task.accountId === accId && task.peerId === chatId && Number(task.messageId) === Number(messageId)
  )), []);

  async function logoutAccount(targetAccountId = accountId) {
    if (!targetAccountId || !confirm(t("确定退出这个 Telegram 账号？"))) return;
    setError("");
    try {
      await api(`/api/accounts/${encodeURIComponent(targetAccountId)}`, { method: "DELETE" });
      if (targetAccountId === accountId) {
        setAccountId("");
        setActiveChat(null);
        setMessages([]);
      }
      await refreshAccounts(true);
    } catch (err) {
      notify(err.message);
    }
  }

  // 2.6.66：链接一律应用内处理，彻底移除 window.open 跳浏览器（fnOS 拦截新窗口
  // 会报错；且群内媒体/帖子链接本来就应该定位到对应会话）。
  // 策略：t.me/tg:// 链接 → 本地会话列表优先命中（零请求直达 + 消息定位）→
  // 未命中走 /api/resolve-link → 失败轻提示（不再回退浏览器）；
  // 外部 http(s) 链接 → 应用内弹窗展示 + 一键复制。
  const navigateToChat = useCallback(async (chat, messageId = 0) => {
    setChats((current) => current.some((item) => item.id === chat.id) ? current : [chat, ...current]);
    const currentActive = activeChatRef.current;
    if (currentActive && currentActive.id !== chat.id) {
      setChatStack((current) => [...current, {
        chat: currentActive,
        scrollTop: messagesRef.current?.scrollTop || 0
      }].slice(-12));
    }
    setView("chats");
    await selectChatRef.current?.(chat, messageId ? { messageId } : {});
  }, []);

  const openTelegramLink = useCallback(async (url) => {
    const { normalized, isTelegramLink, username, privateId, messageId } = telegramLinkParts(url);
    if (!isTelegramLink) {
      setExternalLink(normalized);
      return;
    }
    const currentAccountId = accountIdRef.current;
    if (!currentAccountId) {
      setExternalLink(normalized);
      return;
    }
    // 本地优先：私有群 id / 公开 username 已在会话列表时直接跳转定位，零网络请求。
    const chats = chatsRef.current || [];
    const localHit = privateId
      ? chats.find((item) => String(item.id) === privateId)
      : username
        ? chats.find((item) => String(item.username || "").toLowerCase() === username.toLowerCase())
        : null;
    if (localHit) {
      try {
        await navigateToChat(localHit, messageId);
        return;
      } catch { /* 本地跳转失败继续走服务端解析 */ }
    }
    try {
      const chat = await api("/api/resolve-link", {
        method: "POST",
        body: JSON.stringify({ account: currentAccountId, url: normalized })
      });
      await navigateToChat(chat, messageId || chat.messageId);
    } catch (err) {
      notify(t("无法在应用内打开该链接：{p0}", { p0: err.message.replace(/^RPC_/, "") }));
    }
  }, [navigateToChat, notify]);

  // 2.6.66：资源库/下载任务「定位来源会话」——跳到对应群聊并滚动定位到该媒体消息。
  const jumpToSource = useCallback(async (task) => {
    if (!task?.peerId || !accountIdRef.current) {
      notify(t("该缓存任务缺少来源会话信息，无法定位"));
      return;
    }
    const chats = chatsRef.current || [];
    const chat = chats.find((item) => String(item.id) === String(task.peerId));
    if (chat) {
      await navigateToChat(chat, Number(task.messageId) || 0);
      return;
    }
    // 会话列表没有该会话：私有群/频道构造 t.me/c 链接走服务端解析（peerCache 命中即可定位）。
    const channel = String(task.peerId).match(/^Channel:(\d+)$/);
    try {
      if (channel) {
        const resolved = await api("/api/resolve-link", {
          method: "POST",
          body: JSON.stringify({ account: accountIdRef.current, url: `https://t.me/c/${channel[1]}/${task.messageId || 1}` })
        });
        await navigateToChat(resolved, Number(task.messageId) || resolved.messageId || 0);
        return;
      }
      notify(t("来源会话不在会话列表中，无法定位"));
    } catch (err) {
      notify(t("无法定位来源会话：{p0}", { p0: err.message.replace(/^RPC_/, "") }));
    }
  }, [navigateToChat, notify]);

  const clickInlineButton = useCallback(async (message, button) => {
    if (button.url) {
      openTelegramLink(button.url);
      return;
    }
    if (!button.data) return;
    const chat = activeChatRef.current;
    const accId = accountIdRef.current;
    if (!chat || !accId) return;
    setError("");
    try {
      const result = await api("/api/messages/callback", {
        method: "POST",
        body: JSON.stringify({
          account: accId,
          peer: chat.id,
          messageId: message.id,
          data: button.data
        })
      });
      if (result.url) openTelegramLink(result.url);
      if (result.message) notify(result.message);
      setTimeout(() => reloadActiveRef.current?.().catch((err) => setError(err.message)), 600);
    } catch (err) {
      notify(err.message.replace(/^RPC_/, ""));
    }
  }, [openTelegramLink, notify]);

  const cacheMedia = useCallback(async (message) => {
    const chat = activeChatRef.current;
    const accId = accountIdRef.current;
    if (!chat || !accId) return null;
    setError("");
    try {
      const result = await api(`/api/media/${accId}/${encodeURIComponent(chat.id)}/${message.id}/cache`, { method: "POST" });
      setDownloads((current) => mergeDownloads([result, ...current.filter((item) => item.id !== result.id)]));
      notify(t("{p0} 已加入下载中心的后台缓存队列", { p0: result.fileName || t("视频") }));
      return result;
    } catch (err) {
      notify(err.message);
      throw err;
    }
  }, [notify]);

  // 2.6.65：内置图片查看器（替代 window.open——fnOS 拦截新窗口会报错）。
  const openLightbox = useCallback((payload) => {
    if (!payload?.src) return;
    setLightbox({ src: payload.src, label: payload.label || "" });
  }, []);
  const closeLightbox = useCallback(() => setLightbox(null), []);

  const sendMessage = useCallback(async (text) => {
    const chat = activeChatRef.current;
    const accId = accountIdRef.current;
    if (!text || !chat || !accId) return false;
    try {
      const sent = await api("/api/messages", { method: "POST", body: JSON.stringify({ account: accId, peer: chat.id, text }) });
      shouldScrollBottomRef.current = true;
      setMessages((current) => {
        // R4.53：发出的消息同步进本地缓存（saveMessages 内部幂等去重）。
        saveMessages(accId, chat.id, [...current, sent], false);
        return [...current, sent];
      });
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  }, []);

  function openAnnouncements() {
    if (newestAnnouncementId) localStorage.setItem("feigrame.lastAnnouncement", newestAnnouncementId);
    setAnnouncementOpen(true);
  }

  /* 通知权限申请绝不能阻塞公告弹窗：requestPermission 在部分环境（WebView/iframe/页面未聚焦）
     可能长期不 resolve（2026-09-22 真实浏览器实测挂起 >1.5s 且永不返回），此前先 await 它再开弹窗，
     导致点击铃铛毫无反应。现在改为不等待：申请异步进行，8 秒超时兜底，失败/超时一律按未授权处理。 */
  async function requestNotificationPermission() {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    try {
      const result = await Promise.race([
        Notification.requestPermission(),
        new Promise((resolve) => setTimeout(() => resolve("timeout"), 8000))
      ]);
      setNotifications(result === "granted");
      setNotificationPermission(result === "timeout" ? Notification.permission : result);
    } catch {
      setNotifications(false);
      setNotificationPermission("denied");
    }
  }

  async function loadAnnouncements() {
    const list = await api("/api/announcements").catch(() => []);
    setAnnouncements(list);
  }

  async function loadAbout() {
    const info = await api("/api/about").catch(() => ({}));
    setAbout(info);
  }

  async function loadDownloads() {
    const list = await api("/api/downloads").catch(() => []);
    setDownloads(mergeDownloads(list));
  }

  async function loadSilentCaches() {
    const result = await api("/api/silent-cache").catch(() => ({ enabled: true, rateLimitBps: 0, concurrency: 1, mode: "conservative", tasks: [] }));
    const tasks = Array.isArray(result) ? result : result.tasks || [];
    setSilentCacheState({
      enabled: Array.isArray(result) ? true : result.enabled !== false,
      rateLimitBps: Array.isArray(result) ? 0 : Number(result.rateLimitBps || 0),
      concurrency: Array.isArray(result) ? 1 : Number(result.concurrency || 1),
      mode: Array.isArray(result) ? "conservative" : result.mode || "conservative"
    });
    setSilentCaches(sortSilentCaches(tasks));
  }

  async function updateSilentCacheControl(patch) {
    try {
      if (patch?.reorder) {
        const { fromId, toId } = patch.reorder;
        const current = [...silentCaches];
        const from = current.findIndex((item) => item.id === fromId);
        const to = current.findIndex((item) => item.id === toId);
        if (from < 0 || to < 0) return;
        const [moved] = current.splice(from, 1);
        current.splice(to, 0, moved);
        setSilentCaches(current);
        const result = await api("/api/silent-cache/reorder", {
          method: "POST",
          body: JSON.stringify({ orderedIds: current.map((item) => item.id) })
        });
        setSilentCacheState({ enabled: result.enabled !== false, rateLimitBps: Number(result.rateLimitBps || 0), concurrency: Number(result.concurrency || 1), mode: result.mode || "conservative" });
        setSilentCaches(sortSilentCaches(result.tasks || []));
        return;
      }
      const result = await api("/api/silent-cache/control", { method: "PUT", body: JSON.stringify(patch) });
      setSilentCacheState({ enabled: result.enabled !== false, rateLimitBps: Number(result.rateLimitBps || 0), concurrency: Number(result.concurrency || 1), mode: result.mode || "conservative" });
      setSilentCaches(sortSilentCaches(result.tasks || []));
    } catch (err) {
      notify(err.message);
    }
  }

  async function startSilentCache(task) {
    try {
      // 缓存任务与下载任务同一 Go 任务库，复用 start（queueTask）接口断点续传。
      await api(`/api/downloads/${encodeURIComponent(task.id)}/start`, { method: "POST" });
      await loadSilentCaches();
      notify(t("已开始，从断点续传"));
    } catch (err) {
      notify(err.message);
    }
  }

  async function cancelSilentCache(task) {
    try {
      const result = await api(`/api/silent-cache/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      setSilentCaches((current) => current.filter((item) => item.id !== result.id));
    } catch (err) {
      notify(err.message);
    }
  }

  async function updateDownload(task, action, method = "POST") {
    try {
      const result = await api(`/api/downloads/${encodeURIComponent(task.id)}/${action}`, { method });
      if (result?.id) {
        setDownloads((current) => mergeDownloads([result, ...current.filter((item) => item.id !== result.id)]));
      }
      return result;
    } catch (err) {
      notify(err.message);
      throw err;
    }
  }

  async function startDownload(task) {
    return updateDownload(task, "start");
  }

  async function cancelDownload(task) {
    return updateDownload(task, "cancel");
  }

  async function clearDownload(task) {
    try {
      await api(`/api/downloads/${encodeURIComponent(task.id)}/clear`, { method: "POST" });
      setDownloads((current) => current.filter((item) => item.id !== task.id));
    } catch (err) {
      notify(err.message);
    }
  }

  async function deleteDownload(task) {
    try {
      await api(`/api/downloads/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      setDownloads((current) => current.filter((item) => item.id !== task.id));
    } catch (err) {
      notify(err.message);
    }
  }

  async function loadSettings() {
    const settings = await api("/api/settings").catch(() => ({}));
    setAppSettings({
      notificationEnabled: settings.notificationEnabled !== false,
      notificationPreview: settings.notificationPreview !== false,
      privacyOpenTelegramLinksInApp: settings.privacyOpenTelegramLinksInApp !== false,
      privacyMediaPreview: settings.privacyMediaPreview !== false,
      messageShowSender: settings.messageShowSender !== false,
      foldersEnabled: settings.foldersEnabled !== false,
      foldersShowArchived: Boolean(settings.foldersShowArchived),
      foldersAutoSelectFirst: settings.foldersAutoSelectFirst !== false,
      playerMode: settings.playerMode || "browser",
      windowCloseConfirm: Boolean(settings.windowCloseConfirm),
      idleLockEnabled: Boolean(settings.idleLockEnabled),
      idleLockMinutes: settings.idleLockMinutes || "15"
    });
  }

  // 设置中心页面的账号切换：与侧栏账号下拉同一套复位逻辑。
  function switchAccount(nextId) {
    setAccountId(nextId);
    setActiveChat(null);
    setChatStack([]);
    setMessages([]);
  }

  // 设置中心卡片的轻量开关：本地先生效，再取服务端最新全量 settings 合并回写，避免覆盖未在场字段。
  async function updateAppSetting(patch) {
    setAppSettings((current) => ({ ...current, ...patch }));
    try {
      const latest = await api("/api/settings").catch(() => ({}));
      await api("/api/settings", { method: "PUT", body: JSON.stringify({ ...latest, ...patch }) });
    } catch (err) {
      notify(err.message);
    }
  }

  if (locked) return <IdleLockGate
    minutes={appSettings.idleLockMinutes}
    defaultUsername={me?.username || ""}
    onUnlocked={(result) => {
      setTokenState(result.token);
      setMe(result.user);
      setLocked(false);
      loadSettings().catch(() => {});
    }}
  />;

  if (!token) return <AuthGate onReady={(nextToken, user) => { setTokenState(nextToken); setMe(user); }} />;

  // 2.6.69：隐身任务（图片自动缓存）不计入侧栏下载角标——它们不属于用户关心的下载列表。
  const activeDownloads = downloads.filter((item) => !item.hidden && ["queued", "downloading"].includes(item.status)).length;

  return (
    <div className="fn-layout">
      {toast && <div className="toast-banner" role="status">{toast}</div>}
      {lightbox && <Lightbox src={lightbox.src} label={lightbox.label} onClose={closeLightbox} />}
      {externalLink && <ExternalLinkDialog url={externalLink} onClose={() => setExternalLink("")} onNotify={notify} />}
      <nav className="fn-dock" aria-label={t("主导航")}>
        <div className="fn-dock-brand" title="Feigram"><MessageSquare size={22} /></div>
        <div className="fn-dock-items">
          <button className={cx("fn-dock-item", view === "chats" && "active")} onClick={() => switchView("chats")} title={t("会话")} aria-label={t("会话")}><MessageSquare size={20} /><span>{t("会话")}</span></button>
          <button className={cx("fn-dock-item", view === "library" && "active")} onClick={() => switchView("library")} title={t("资源库")} aria-label={t("资源库")}><Library size={20} /><span>{t("资源库")}</span></button>
          <button className={cx("fn-dock-item", view === "downloads" && "active")} onClick={() => switchView("downloads")} title={t("下载中心")} aria-label={t("下载中心")}>
            <Download size={20} /><span>{t("下载")}</span>
            {activeDownloads > 0 && <b className="fn-dock-count">{activeDownloads}</b>}
          </button>
          <div className="fn-dock-sep" role="separator" aria-hidden="true" />
          <button className={cx("fn-dock-item", view === "admin" && "active")} onClick={() => { setView("admin"); setAnnouncementOpen(false); }} title={me?.role === "admin" ? t("管理后台") : t("账号管理")} aria-label={t("管理")}>
            <Users size={20} /><span>{t("管理")}</span>
            {unreadAnnouncement && <b className="fn-dock-count fn-dock-count--notice">1</b>}
          </button>
        </div>
        <div className="fn-dock-foot">
          <button className="fn-dock-item" onClick={toggleTheme} title={t("切换主题")} aria-label={t("切换主题")}>{theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}<span>{t("主题")}</span></button>
          <button className="fn-dock-item fn-dock-me" onClick={() => setView("admin")} title={me?.nickname || me?.username || t("我的账号")} aria-label={t("我的账号")}>
            <span className="fn-dock-avatar">{(me?.nickname || me?.username || "F").slice(0, 1).toUpperCase()}</span>
          </button>
        </div>
      </nav>
      <div className="fn-main">
        <div className={cx("fn-content", view === "chats" && "fn-content--flush")}>
          {view === "admin" && <AdminPage
            canAdmin={me?.role === "admin"}
            accounts={accounts}
            accountId={accountId}
            onSwitchAccount={switchAccount}
            onLogoutAccount={logoutAccount}
            onAccountsChanged={() => refreshAccounts(true)}
            onSettingsChanged={loadSettings}
            socket={socket}
            theme={theme}
            onToggleTheme={toggleTheme}
            scheme={scheme}
            onSchemeChange={switchScheme}
            appSettings={appSettings}
            onUpdateSetting={updateAppSetting}
            onOpenAnnouncements={openAnnouncements}
            unreadAnnouncement={unreadAnnouncement}
            notificationPermission={notificationPermission}
            onRequestNotificationPermission={requestNotificationPermission}
            about={about}
          />}
          {view === "library" && <LibraryPage accountId={accountId} downloads={downloads} silentCaches={silentCaches} onPlay={openLibraryItem} onLocate={jumpToSource} />}
          {view === "downloads" && <DownloadCenter
            open
            downloads={downloads}
            onStart={startDownload}
            onCancel={cancelDownload}
            onClear={clearDownload}
            onDelete={deleteDownload}
            onPlay={playDownload}
            silentCacheState={silentCacheState}
            silentCaches={silentCaches}
            onRefreshSilentCaches={loadSilentCaches}
            onSilentCacheControl={updateSilentCacheControl}
            onCancelSilentCache={cancelSilentCache}
            onStartSilentCache={startSilentCache}
          />}
          {view === "chats" && <div className={cx("app-shell fn-chats", activeChat && "chat-open")}>
      <aside className="sidebar">
        <div className="account-row current-account-row">
          {activeAccount ? <>
            <Avatar accountId={activeAccount.id} label={activeAccount.displayName || activeAccount.label} size={40} />
            <div className="current-account-copy">
              <strong>{activeAccount.displayName || activeAccount.label}</strong>
              <span>{activeAccount.username ? `@${activeAccount.username}` : activeAccount.phoneNumber || "Telegram"}</span>
            </div>
            {accounts.length > 1 && <select value={accountId} onChange={(event) => {
              setAccountId(event.target.value);
              setActiveChat(null);
              setChatStack([]);
              setMessages([]);
            }} title={t("切换 Telegram 账号")}>
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.displayName || account.label}</option>)}
            </select>}
          </> : <button className="secondary action-button" onClick={() => { setView("admin"); setAnnouncementOpen(false); }}><Plus size={18} />{t("添加 Telegram 账号")}</button>}
        </div>
        <div className="sidebar-main">
          {/* 2.6.58：对齐设计稿——文件夹由左侧竖轨改为搜索框下横向筛选 chips；
              会话列表增加「置顶会话 / 最近会话」分组标题。 */}
          <div className="chat-pane">
            {/* 2.6.60：搜索框下沉为独立组件——输入过程不再触发 App 全量重渲染（回车才提交）。 */}
            <ChatSearch onSearch={(q) => { setQuery(q); loadChats(q); }} onClear={() => { setQuery(""); loadChats(""); }} />
            {appSettings.foldersEnabled && <nav className="folder-tabs" aria-label={t("聊天文件夹筛选")}>
              <button type="button" className={cx(activeFolder === "all" && "on")} onClick={() => setActiveFolder("all")}>
                <MessageSquare size={13} />{t("全部 ")}<b>{chats.length}</b>
              </button>
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  className={cx(String(activeFolder) === String(folder.id) && "on")}
                  title={folder.title}
                  onClick={() => setActiveFolder(folder.id)}
                >
                  {folder.emoticon ? <span className="folder-tabs-emoji">{folder.emoticon}</span> : <Folder size={13} />}
                  {folder.title} <b>{folder.chatIds?.length || 0}</b>
                </button>
              ))}
            </nav>}
            <div className="chat-list">
              {error && !activeChat && <div className="sidebar-error">
                <strong>{t("加载失败")}</strong>
                <span>{error}</span>
                <button type="button" onClick={() => {
                  refreshAccounts(true);
                  if (accountId) loadChats(query);
                }}>{t("重新加载")}</button>
              </div>}
              {(() => {
                const isPinned = (chat) => Boolean(chat.pinned ?? chat.isPinned);
                const pinned = visibleChats.filter(isPinned);
                const recent = visibleChats.filter((chat) => !isPinned(chat));
                const renderItem = (chat) => <button key={chat.id} className={cx("chat-item", activeChat?.id === chat.id && "active")} onClick={() => selectChat(chat)}>
                  <Avatar accountId={accountId} peerId={chat.id} label={chat.title} />
                  <span className="chat-copy">
                    <span className="chat-line"><strong>{chat.title}</strong>{chat.lastMessage?.date && <time>{chatListTime(chat.lastMessage.date)}</time>}</span>
                    <small>{chat.lastMessage?.text || chat.type}</small>
                  </span>
                  {chat.unreadCount > 0 && <span className="badge">{chat.unreadCount}</span>}
                </button>;
                return <>
                  {pinned.length > 0 && <div className="ctx-title">{t("置顶会话")}</div>}
                  {pinned.map(renderItem)}
                  {(recent.length > 0 || pinned.length > 0) && <div className="ctx-title">{t("最近会话")}</div>}
                  {recent.map(renderItem)}
                </>;
              })()}
              {!visibleChats.length && !error && <div className="empty">{t("暂无会话")}</div>}
            </div>
          </div>
        </div>
      </aside>
      <section className="conversation">
        {activeChat ? <>
          <header className="conversation-head">
            <button className={cx("icon-button", chatStack.length ? "nav-back-button" : "back-button")} onClick={chatStack.length ? returnToPreviousChat : () => setActiveChat(null)} title={chatStack.length ? t("返回上层位置") : t("返回会话列表")}><ArrowLeft size={18} /></button>
            <button className="conversation-title-button" type="button" onClick={openChatInfo} title={t("查看群组信息")}>
              <Avatar accountId={accountId} peerId={activeChat.id} label={activeChat.title} size={42} />
              <span><h2>{activeChat.title}</h2><p>{chatDetails?.participantsCount
                ? t("{p0} 位{p1}{p2}", { p0: chatDetails.participantsCount.toLocaleString("zh-CN"), p1: chatDetails.type === "channel" || activeChat.type === "channel" ? t("订阅者") : t("成员"), p2: chatDetails.onlineCount ? t(" · {p0} 人在线", { p0: chatDetails.onlineCount }) : "" })
                : <>{activeChat.type}{activeChat.username ? ` @${activeChat.username}` : ""}</>}</p></span>
            </button>
            <button className={cx("icon-button", chatInfoOpen && "active")} onClick={() => (chatInfoOpen ? setChatInfoOpen(false) : openChatInfo())} title={t("媒体与文件")}><Info size={18} /></button>
          </header>
          {error && <p className="error inline">{error}</p>}
          <div className="messages" ref={messagesRef}>
            {hasOlder && <button className="history-button" onClick={loadOlderMessages} disabled={loadingOlder}>{loadingOlder ? t("加载中") : t("加载更早消息")}</button>}
            {messageItems.map((item, index) => {
              const ids = item.type === "group" ? item.messages.map((message) => String(message.id)) : [String(item.message.id)];
              const firstDate = (item.type === "group" ? item.messages[0] : item.message)?.date;
              const prevDate = index > 0 ? ((messageItems[index - 1].type === "group" ? messageItems[index - 1].messages[0] : messageItems[index - 1].message)?.date) : null;
              const dayLabel = chatDayLabel(firstDate);
              const prevLabel = prevDate ? chatDayLabel(prevDate) : null;
              return <Fragment key={item.id}>
                {dayLabel && dayLabel !== prevLabel && <div className="date-pill">{dayLabel}</div>}
                <MessageBubble
                item={item}
                accountId={accountId}
                chatId={activeChat.id}
                showSender={appSettings.messageShowSender}
                showMedia={appSettings.privacyMediaPreview}
                playerMode={appSettings.playerMode}
                lang={getLang()}
                onOpenLink={openTelegramLink}
                onInlineButton={clickInlineButton}
                onCacheMedia={cacheMedia}
                onViewImage={openLightbox}
                getTask={getTaskFor}
                highlighted={ids.includes(String(highlightMessageId))}
                dataMids={ids.join(" ")}
              />
              </Fragment>;
            })}
            {busy && <div className="empty">{t("加载中")}</div>}
          </div>
          {/* 2.6.60：输入区下沉为 Composer 组件（本地草稿 + 自动增高 + emoji 外点关闭）。 */}
          <Composer onSubmit={sendMessage} />
        </> : <div className="blank-state">
          <MessageSquare size={40} />
          <h2>{t("选择或添加一个 Telegram 账号")}</h2>
          {error && <p className="error inline">{error}</p>}
          {error && <button className="secondary action-button" type="button" onClick={() => {
            refreshAccounts(true);
            if (accountId) loadChats(query);
          }}><RefreshCw size={16} />{t("重新加载")}</button>}
        </div>}
      </section>
        {/* 2.6.59：资料栏作为 app-shell 第三列（对齐设计稿推挤式展开），不再是 fixed 抽屉 */}
        <ChatInfoPanel
          open={chatInfoOpen}
          accountId={accountId}
          chat={activeChat}
          details={chatDetails}
          loading={chatDetailsLoading}
          autoCacheKinds={activeChat ? normalizeAutoCacheEntry(autoCacheChats[`${accountId}:${activeChat.id}`]) : null}
          autoCacheResult={autoCacheResult}
          autoCacheBusy={autoCacheBusy}
          cachedKeys={cachedMediaKeys}
          onAutoCacheChange={setChatAutoCache}
          onOpenMedia={openInfoMedia}
          onViewChange={switchView}
          onClose={() => setChatInfoOpen(false)}
        />
          </div>}
        </div>
      </div>
      <InfoModal announcements={announcements} about={about} open={announcementOpen} onClose={() => setAnnouncementOpen(false)} />
      <PlaybackModal item={playback} playerMode={appSettings.playerMode} onClose={() => setPlayback(null)} />
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
