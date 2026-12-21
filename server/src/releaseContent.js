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
  {
    id: "release-2.6.60",
    title: "Feigram 2.6.60 更新",
    version: "2.6.60",
    level: "success",
    createdAt: "2026-12-21T11:58:21.000Z",
    body: [
"复盘完整代码并借鉴 Telegram 官方客户端优化措施，全面优化流畅度与体验",
      "修复实时消息通道断裂：对当前会话做 ID 锚定增量补拉（8s），新消息即时可见并触发通知/自动缓存",
      "下载轮询自适应节奏（任务中 3s / 空闲 20s / 后台 30s），空闲不再空转，回到前台立即补拉",
      "输入框与搜索框状态下沉隔离 + 消息气泡 React.memo：打字不再重渲染整条消息流（输入卡顿根治）",
      "输入框自动增高（上限约 6 行）、emoji 弹层支持点击外部与 Esc 关闭",
      "自动缓存升级：群组会话新增图片、文件两类独立开关，支持历史深度补扫与新消息即时缓存",
      "修复 message:new 陈旧闭包导致缓存写入错误会话的问题；修复头像加载失败后永久显示首字母的问题",
      "当前会话前台时不再弹新消息系统通知（仅后台/失焦提示）",
      "Intl.DateTimeFormat 模块级复用，消息流时间格式化不再每帧新建实例"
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
