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
  {
    id: "release-2.6.51",
    title: "Feigram 2.6.51 更新",
    version: "2.6.51",
    level: "success",
    createdAt: "2026-10-11T09:30:00.000Z",
    body: [
      "修复后台缓存扫描的统计偏差：已取消任务不再被计入「已提交」",
      "下载中心任务数与提示文案保持一致，避免「提交 100 实际只有 2 个」的落差",
      "群后台缓存单次提交上限 100 保持，30→100 的改动不受影响"
    ].join("\n")
  },
  {
    id: "release-2.6.50",
    title: "Feigram 2.6.50 更新",
    version: "2.6.50",
    level: "success",
    createdAt: "2026-10-11T08:35:00.000Z",
    body: [
"群后台缓存单次提交上限由 30 提升至 100",
      "大群一次可提交更多视频，减少重复勾选补齐的轮次",
      "扫描深度翻页与「已入队按重复跳过、不占名额」逻辑不变；达上限仍提示可继续向更早历史补齐"
    ].join("\n")
  },
  {
    id: "release-2.6.49",
    title: "Feigram 2.6.49 更新",
    version: "2.6.49",
    level: "success",
    createdAt: "2026-10-07T14:23:54.000Z",
    body: [
"资源库已缓存视频本地优先直出，点播秒开、离线可播",
      "在线代理增加 20s 超时，拉流卡死不再永久转圈",
      "上游失败显式返回错误码，前端可正常提示而非静默转圈",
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
