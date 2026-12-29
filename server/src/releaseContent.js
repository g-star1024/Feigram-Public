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
    id: "release-2.6.79",
    title: "Feigram 2.6.79 更新",
    version: "2.6.79",
    level: "success",
    createdAt: "2026-12-29T11:13:47.000Z",
    body: [
"管理后台五页化：账号管理、外观、隐私与安全、服务端设置、运行诊断改为页面式布局，替代原弹层",
      "管理后台 UI 全面重设计，并针对手机端适配（导航横滑、卡片单列、操作按钮换行）",
      "「飞牛账户」文案统一更新为「Feigram 账户」",
      "设置中心新增「离开后锁定」：离开超时自动锁定客户端，重新访问需输入账户密码；后台下载、自动缓存与 Telegram 会话不受影响",
      "超级管理员账户受保护：不可禁用、不可删除；仅 user 账户可禁用或删除",
      "新增英文词条约 110 条，界面语言切换覆盖完整",
      "浏览器标签页新增 Feigram 品牌图标（favicon），iOS 主屏与收藏夹同步生效"
    ].join("\n")
  },
  {
    id: "release-2.6.78",
    title: "Feigram 2.6.78 更新",
    version: "2.6.78",
    level: "success",
    createdAt: "2026-12-28T07:17:39.000Z",
    body: [
"登录凭据混合模式：发布产物内置应用凭据，普通用户安装后零配置直接登录",
      "登录框移除「账号名称」输入框，验证码登录仅填手机号",
      "修复扫码确认后页面无反应：状态轮询改为持续重试，超时层级理顺",
      "修复扫码确认撞上二维码刷新/DC 迁移窗口时授权被丢弃的问题",
      "扫码登录支持两步验证密码阶段，流程异常时提供重新生成与回退入口"
    ].join("\n")
  },
  {
    id: "release-2.6.77",
    title: "Feigram 2.6.77 更新",
    version: "2.6.77",
    level: "success",
    createdAt: "2026-12-28T02:30:27.000Z",
    body: [
"登录框新增「扫码登录」：与 Telegram Web 官方一致，Telegram App → 设置 → 设备 → 链接桌面设备 扫码即登录",
      "扫码遇两步验证（云密码）直接在扫码面板内提交，无需切换验证码方式（对齐官方 QR + 2FA 流程）",
      "二维码有效期倒计时、过期自动刷新、扫码异常一键重试或改用验证码登录，双方式随时互切"
    ].join("\n")
  },
  {
    id: "release-2.6.76",
    title: "Feigram 2.6.76 更新",
    version: "2.6.76",
    level: "success",
    createdAt: "2026-12-28T01:39:07.000Z",
    body: [
"手机端修复：移除底栏右下角的主题/头像悬浮按钮（主题切换在设置中心已有，头像与管理入口重复）",
      "手机端修复：下载中心任务列表与筛选 chips 之间补充 12px 间距",
      "手机端修复：资源库媒体网格与筛选 chips 之间补充 12px 间距"
    ].join("\n")
  },
  {
    id: "release-2.6.75",
    title: "Feigram 2.6.75 更新",
    version: "2.6.75",
    level: "success",
    createdAt: "2026-12-23T15:40:06.000Z",
    body: [
"服务端错误消息中英双语：客户端切换语言后，服务端返回的错误/状态消息跟随返回对应语言（按请求语言判定）",
      "GitHub README 升级为中英双语版，功能特性更新至 2.6.74"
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
