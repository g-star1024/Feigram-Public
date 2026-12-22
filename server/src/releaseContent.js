const about = {
  title: "关于 Feigram",
  publisherName: "g-star1024",
  supportEmail: "",
  releaseUrl: "https://github.com/g-star1024/Feigram-Public",
  privacyPolicyUrl: "https://github.com/g-star1024/Feigram-Public/blob/main/docs/privacy-policy.md",
  termsUrl: "https://github.com/g-star1024/Feigram-Public/blob/main/docs/terms-of-service.md",
  body: [
    "Feigram Public 是第三方开发的非官方 Telegram 客户端，仅适用于飞牛 OS / fnOS。",
    "Feigram 不隶属于 Telegram、Telegram Messenger Inc. 或飞牛官方。",
    "公开部署前请配置 HTTPS，并在发布仓库中同步隐私政策、服务条款和支持邮箱。"
  ].join("\n")
};

const announcements = [
  {
    id: "release-2.6.69",
    title: "Feigram 2.6.69 更新",
    version: "2.6.69",
    level: "success",
    createdAt: "2026-12-22T12:12:34.000Z",
    body: [
"照片缓存/下载根治：此前照片消息从未携带下载元数据（fileId/accessHash 恒空），原生账号的照片缓存任务一律「缺少 file location 元数据」失败；现补全照片下载链路（Go 序列化元数据 + InputPhotoFileLocation 照片位置下载，自动选最大光栅尺寸），存量失败任务用「全部重试」即可恢复",
      "缩略图 LIMIT_INVALID 修复：upload.getFile 的读取位置/长度未按 Telegram 4096 字节对齐导致缩略图拉取 400 报错；现读取时自动对齐并裁剪，视频光栅缩略图与照片缩略图恢复",
      "关闭确认提示修正：补上 fnOS 开放 API 的 manifest 声明（micro_app），此前宿主桥未启用导致开关不生效"
    ].join("\n")
  },
  {
    id: "release-2.6.68",
    title: "Feigram 2.6.68 更新",
    version: "2.6.68",
    level: "success",
    createdAt: "2026-12-22T10:21:17.000Z",
    body: [
"缩略图根治（第二轮）：修复 Go blob 端点对同一连接重复握手的致命缺陷——之前缩略图/媒体请求在首次解析后必报「client already closed」，凡需真实拉取的缩略图（视频光栅图、照片渐进式尺寸）100% 失败 502，资源库整页无图；现在整个请求在单次连接会话内完成，分块共享连接且不再重复解析消息",
      "负缓存纠偏：瞬时错误（连接中断/超时）不再缓存 10 分钟，仅真无缩略图的瓦片才缓存，故障不再被放大成持续失败",
      "新增设置「关闭窗口前确认提示」：开启后在 fnOS 桌面内点击窗口关闭按钮会先弹出确认，防止误关（fnOS 对网页应用不提供最小化到托盘的系统接口，此为宿主能力内最接近的等效行为）"
    ].join("\n")
  },
  {
    id: "release-2.6.67",
    title: "Feigram 2.6.67 更新",
    version: "2.6.67",
    level: "success",
    createdAt: "2026-12-22T09:15:12.000Z",
    body: [
"缩略图兜底根治：无真实光栅缩略图的频道/机器人视频改用 Telegram 内联 stripped 小图本地还原（gotd thumbnail.Expand，tdesktop 同款算法），不再「暂无缩略图」404",
      "错误诊断透出：缩略图失败时记录并返回 Go 侧具体原因（暂无缩略图/消息不存在/peer 解析失败等），不再笼统「缩略图不可用」",
      "失败负缓存：失败的缩略图 10 分钟内不再重复请求，消除资源库整页 404/超时风暴与日志刷屏",
      "上游超时 20s→35s：与 Go 内部超时对齐，避免 Node 抢跑中断在途请求（此前日志中的 AbortError）"
    ].join("\n")
  },
  {
    id: "release-2.6.66",
    title: "Feigram 2.6.66 更新",
    version: "2.6.66",
    level: "success",
    createdAt: "2026-12-22T07:47:34.000Z",
    body: [
"资源库缩略图根治：修复 Go 侧缩略图尺寸选择缺陷——此前 thumbs 数组里混入的内联条目（stripped/矢量轮廓）与全 progressive 照片尺寸全部误判为\"暂无缩略图\"，导致瓦片整页 404 空白",
      "缩略图本地磁盘缓存：成功一次即落盘，资源库翻回零请求秒开，离线/消息失效后仍可显示",
      "链接导航策略重做：群内 t.me/帖子链接一律应用内跳转到对应会话并定位消息（本地会话列表优先命中，零请求直达），失败轻提示，不再跳浏览器",
      "外部链接应用内弹窗：展示链接与一键复制，不再被 fnOS 拦截报错；tg:// 链接自动归一化为 t.me 处理",
      "资源库/媒体面板图片点击改内置查看器（Lightbox），文件改同源下载，彻底移除媒体 window.open",
      "资源库瓦片新增「定位来源会话」按钮：一键跳转对应群聊并滚动定位到该媒体消息"
    ].join("\n")
  },
  {
    id: "release-2.6.65",
    title: "Feigram 2.6.65 更新",
    version: "2.6.65",
    level: "success",
    createdAt: "2026-12-22T03:04:00.000Z",
    body: [
"【根治】媒体库缩略图不显示 + 会话图片长时间转圈：服务端 /thumbnail 端点此前误把完整媒体当缩略图返回（视频最大 1.7GB 必失败、大图\"缩略图\"实为原图），现正确传 thumb=1 给 Go 侧取真正的消息缩略图（视频关键帧/文档缩略图/照片小图，仅几十 KB）——媒体库视频缩略图、会话图片预览、资料栏九宫格全部受益",
      "新增内置图片查看器：点击会话图片在应用内全屏查看原图（Esc/点击遮罩关闭，加载中有转圈指示），不再跳转浏览器——解决 fnOS 拦截新窗口报错的问题",
      "图片加载超时兜底：请求发起后 30 秒无响应自动转失败态并释放并发名额，显示失败占位图标，杜绝「骨架屏无限转圈」",
      "管理后台小窗口瀑布流：中等宽度（769–1359px）卡片按列瀑布式紧密堆叠（高度互不牵制无留白），窄屏单列/宽屏四卡一行不变"
    ].join("\n")
  },
];

function readAbout() {
  return about;
}

function compareVersion(a, b) {
  const left = String(a || "").split(".").map((part) => Number(part) || 0);
  const right = String(b || "").split(".").map((part) => Number(part) || 0);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (right[index] || 0) - (left[index] || 0);
    if (diff) return diff;
  }
  return 0;
}

function readAnnouncements() {
  return announcements.slice().sort((a, b) => compareVersion(a.version, b.version) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

module.exports = {
  readAbout,
  readAnnouncements
};
