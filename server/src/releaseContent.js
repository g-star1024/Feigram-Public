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
  {
    id: "release-2.6.64",
    title: "Feigram 2.6.64 更新",
    version: "2.6.64",
    level: "success",
    createdAt: "2026-12-21T16:02:22.000Z",
    body: [
"资源库视频/图片瓦片接入真实缩略图（复用 Telegram 生成的媒体缩略图端点，视频取关键帧、仅几十 KB），取代原纯色渐变占位；加载失败自动回退渐变+图标，视频缩略图叠加播放按钮浮层——资源库一屏可辨识内容",
      "会话图片加载状态可视化：排队/在途显示微光骨架屏（不再出现空白框），加载失败显示图片占位图标（不再空白），消息流图片与资料栏九宫格同步生效",
      "媒体加载队列视口优先（对齐 Telegram Web「只渲染可视项」策略）：长会话中图片按排队顺序加载时，进入视口的图自动插队到最前——可见内容不再排在成片离屏图后面等待（实测视口图 2 秒内全部就绪）",
      "资源库缩略图接入内存 blob 缓存：回访资源库零请求秒开"
    ].join("\n")
  },
  {
    id: "release-2.6.63",
    title: "Feigram 2.6.63 更新",
    version: "2.6.63",
    level: "success",
    createdAt: "2026-12-21T14:47:28.000Z",
    body: [
"未打开会话时，空态提示（选择或添加一个 Telegram 账号）占满主区域并垂直水平居中，不再贴顶（根因：conversation 为 grid 容器，空态作为唯一子项落在 auto 行）",
      "头像图片 alt 置空：加载失败瞬间不再闪现文件名文字，直接干净回退首字母占位"
    ].join("\n")
  },
  {
    id: "release-2.6.62",
    title: "Feigram 2.6.62 更新",
    version: "2.6.62",
    level: "success",
    createdAt: "2026-12-21T14:11:20.000Z",
    body: [
"离屏渲染跳过（对齐 Telegram Web A 消息窗口渲染策略）：消息行、日期胶囊、会话列表项、资料栏媒体九宫格、资源库瓦片启用 content-visibility:auto + 尺寸记忆，浏览器跳过视口外元素的排版与绘制——长会话（600 条缓存上限）滚动与切换会话时渲染成本大幅下降，DOM 仍可被消息定位（scrollIntoView）正常命中（已实测验证）",
      "缩略图内存 blob 缓存（对齐 Telegram 多级缓存）：新增 L1 LRU 缓存（150 条 + 引用计数），首次加载后后台转 blob 入缓存，回访会话缩略图零请求零解码直接渲染、不占媒体并发名额（已实测：回访图片 blob 直出）；缓存驱逐仅回收无引用条目，杜绝「用着用着裂图」",
      "消息流图片、视频海报帧、资料栏九宫格全部接入缓存回填链路"
    ].join("\n")
  },
  {
    id: "release-2.6.61",
    title: "Feigram 2.6.61 更新",
    version: "2.6.61",
    level: "success",
    createdAt: "2026-12-21T12:20:57.000Z",
    body: [
"修复长群名与会话时间、未读徽章重叠（实测根因：grid 项 min-width:auto 被 nowrap 内容撑破轨道），标题正确省略号截断",
      "头像/缩略图加载失败不再显示裂图与文件名残影：QueuedImage 失败自动隐藏，头像回退首字母占位",
      "图片预览改为缩略图优先加载（省流量秒开），缩略图不可用自动回退原图，点击打开的仍是原图（Telegram 官方同款策略）",
      "修复中等宽度窗口下管理后台四卡错位：明确断点排布（≤768px 单列 / 中等宽度 2×2 / ≥1360px 四卡一行）"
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
