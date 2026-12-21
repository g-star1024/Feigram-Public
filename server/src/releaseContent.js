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
    id: "release-2.6.56",
    title: "Feigram 2.6.56 更新",
    version: "2.6.56",
    level: "success",
    createdAt: "2026-12-21T07:18:18.000Z",
    body: [
"整体框架 1:1 对齐设计稿：移除顶栏，导航轨重排（会话/资源库/下载 | 管理），圆标 logo + 分隔线 + 底部主题与我的头像",
      "会话页 1:1：会话列表显示时间，消息流按「今天/昨天/周X」日期胶囊分组",
      "会话头副标题显示成员数与在线数（打开会话即静默预取群信息）",
      "出站气泡改 Telegram 浅绿、消息区墙纸渐变、输入栏胶囊化 + 圆形发送钮",
      "设置中心页面化：管理后台四卡（账号管理/外观/隐私与安全/运行诊断），公告入口移入管理页并带未读徽标",
      "服务端配置等高级能力保留在「高级设置」弹层"
    ].join("\n")
  },
  {
    id: "release-2.6.55",
    title: "Feigram 2.6.55 更新",
    version: "2.6.55",
    level: "success",
    createdAt: "2026-12-21T06:49:37.000Z",
    body: [
"下载中心头部严格对齐设计稿：单行副标题 + 全部暂停/全部重试双按钮 + 单排状态筛选",
      "来源筛选与缓存批量操作（全选缓存/缓存运行/刷新）收敛到左侧栏「统一队列」区",
      "批量操作条改为勾选缓存任务后才出现，默认头部更清爽",
      "侧栏隐藏断点对齐设计稿（≤768px 才收敛为主区筛选 chips）",
      "默认视觉方案切换为 A · 飞牛蓝精炼（可随时一键切回 B · 青绿沉静）"
    ].join("\n")
  },
  {
    id: "release-2.6.54",
    title: "Feigram 2.6.54 更新",
    version: "2.6.54",
    level: "success",
    createdAt: "2026-12-21T06:15:28.000Z",
    body: [
"UI 对齐设计稿：下载中心与资源库改为「左侧筛选栏 + 主区」双栏版式",
      "下载任务行与资源库媒体卡片重绘为设计稿紧凑样式（类型色块、来源徽章、状态内联、图标操作）",
      "下载中心新增来源筛选（全部任务/手动下载/自动缓存）与任务搜索，新增「全部暂停/全部重试」批量操作",
      "资源库新增类型筛选与媒体搜索，卡片显示体积徽章与缓存状态",
      "修复空账号态「添加 Telegram 账号」按钮与搜索框重叠的布局破损"
    ].join("\n")
  },
  {
    id: "release-2.6.53",
    title: "Feigram 2.6.53 更新",
    version: "2.6.53",
    level: "success",
    createdAt: "2026-12-21T01:49:41.000Z",
    body: [
"合并 refactor 分支的 2.6.49~2.6.51 后端修复：资源库本地优先播放（已在 2.6.48 主线）、群后台缓存单次提交上限 30→100、已取消任务不再被误计为「已提交」",
      "本次同时包含 2.6.52 的 UI 视觉系统升级：B 青绿沉静默认 + A 飞牛蓝精炼可切换（各含亮/暗主题）、令牌体系重构与 WCAG AA 对比度达标",
      "后台缓存扫描新增 cancelled 计数与前端「X 个已取消、不再自动提交」提示，「提交 100 实际只有 2 个」的统计落差已消除"
    ].join("\n")
  },
  {
    id: "release-2.6.52",
    title: "Feigram 2.6.52 更新",
    version: "2.6.52",
    level: "success",
    createdAt: "2026-12-20T15:04:10.000Z",
    body: [
"UI 视觉系统升级：以 B 青绿沉静为默认方案，新增 A 飞牛蓝精炼方案，两者各含亮/暗主题，可通过侧栏「方案」按钮或管理后台「外观」页实时切换并记忆",
      "令牌体系重构：tokens.css 统一为主色/文字四级/语义色/阴影/遮罩/玻璃等语义变量，补齐 on-* 前景令牌，硬编码颜色收敛到令牌，四套主题关键配色全部达到 WCAG AA",
      "逐组件映射：shell/screens/app 样式中品牌色背景上的白色前景、链接色、登录页渐变、抽屉阴影按 B 方案令牌化，媒体播放器纯黑背景等功能性颜色保留",
      "补齐登录/账号/设置等表单控件的 autocomplete 属性，消除浏览器自动填充提示",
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
