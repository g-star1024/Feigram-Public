const about = {
  title: "关于 Feigram",
  publisherName: "g-star1024",
  supportEmail: "",
  releaseUrl: "https://github.com/g-star1024/Feigram-Public",
  privacyPolicyUrl: "https://github.com/g-star1024/Feigram-Public/blob/main/docs/privacy-policy.md",
  termsUrl: "https://github.com/g-star1024/Feigram-Public/blob/main/docs/terms-of-service.md",
  body: [
    "Feigram Public 是第三方开发的非官方 Telegram 客户端，支持飞牛 OS / fnOS、Docker、macOS、Windows 与 Android。",
    "Feigram 不隶属于 Telegram、Telegram Messenger Inc. 或飞牛官方。",
    "公开部署前请配置 HTTPS，并在发布仓库中同步隐私政策、服务条款和支持邮箱。"
  ].join("\n")
};

// 复盘应用内所有位置的风险与说明提示，统一收录进「管理后台 → 关于我们」。
const notices = [
  {
    id: "non-official",
    title: "非官方客户端声明",
    body: "Feigram Public 是由第三方开发者独立维护的非官方 Telegram 客户端，不隶属于 Telegram、Telegram Messenger Inc. 或飞牛官方；Telegram 名称与标识归其权利人所有。你在本应用中的所有操作均发生在你与 Telegram 之间，本应用仅作为客户端转发请求与展示数据。"
  },
  {
    id: "telegram-compliance",
    title: "Telegram 合规与账号风控提示",
    body: "使用本应用即表示你已阅读并同意遵守 Telegram 服务条款。第三方客户端登录的账号会被 Telegram 自动观察；请勿滥用、刷量或违反平台规则，否则可能导致账号受限或封禁。本应用内置开发者自有的应用凭据，你也可以在设置中心换用自有的 api_id / api_hash（于 my.telegram.org 申请）。"
  },
  {
    id: "credentials",
    title: "应用凭据（api_id / api_hash）说明",
    body: "本应用构建时内置开发者自有的 api_id / api_hash（申请于 my.telegram.org），普通用户安装后零配置即可登录；管理员可在「服务端设置 → Telegram API」换用自有凭据，保存后立即生效，原内置凭据自动回落。任何 API 配置都不应被视为保密安全边界，请自行评估风控与平台规则风险。"
  },
  {
    id: "session-device",
    title: "会话与设备安全",
    body: "扫码登录由 Telegram 官方 App 确认；Telegram 会话以本地密钥加密后保存在服务端，不会回传给开发者。你可以在 Telegram「设置 → 设备」中随时查看并终止本应用的会话；退出登录会同时删除服务端保存的会话记录。"
  },
  {
    id: "deployment",
    title: "部署安全建议",
    body: "自托管环境的安全由运行者负责：公开访问请启用 HTTPS，设置强管理员密码，限制注册入口（仅管理员创建账户），定期更新应用与操作系统，并定期检查缓存目录、日志与备份。"
  },
  {
    id: "limitations",
    title: "功能与解码限制",
    body: "本应用尽力接近 Telegram 官方客户端体验，但不保证完整支持所有官方功能。部分视频格式取决于浏览器解码能力，无法在线播放时可下载后使用系统播放器打开。运行诊断中的速度等数据来自真实运行任务，仅供运维参考。"
  }
];

// 免责声明：段落 [{ heading, body }]，同步维护于 docs/disclaimer.md。
const disclaimer = [
  {
    heading: "软件性质",
    body: "Feigram Public（下称「本应用」）由第三方开发者独立开发与维护，属于非官方 Telegram 客户端，不隶属于 Telegram、Telegram Messenger Inc.、飞牛信息或任何官方机构。Telegram、飞牛 OS 等名称与标识归其相应权利人所有。"
  },
  {
    heading: "按现状提供",
    body: "本应用按「现状」提供，开发者不承诺服务不中断、无错误或与 Telegram 官方客户端完全兼容。因使用、部署、公开发布或配置本应用所产生的风险，由运行者与使用者自行承担。"
  },
  {
    heading: "账号风险",
    body: "第三方客户端登录的 Telegram 账号会被 Telegram 自动观察。请勿滥用、刷量、批量营销或违反 Telegram 服务条款，否则可能导致账号受限或封禁。因账号风控造成的任何损失，开发者不承担责任。"
  },
  {
    heading: "数据与安全",
    body: "本应用的所有数据（账户、会话、媒体缓存、日志）均保存在你自托管的服务器或设备本地，开发者不收集、不上传任何用户数据至开发者自有服务器。服务器与设备的安全（HTTPS、账户密码、磁盘与备份）由运行者自行负责。"
  },
  {
    heading: "法律合规",
    body: "使用者应遵守所在地法律法规、Telegram 服务条款及发布平台规则，不得将本应用用于任何违法、侵权、骚扰、垃圾信息或规避平台规则的用途，后果由使用者自行承担。"
  },
  {
    heading: "责任限制",
    body: "在法律允许的最大范围内，开发者不对因使用或无法使用本应用而造成的任何直接或间接损失（包括但不限于数据丢失、账号受限、服务中断、商业损失）承担责任。"
  },
  {
    heading: "联系与反馈",
    body: "如对本声明有疑问，请通过应用内「关于我们」或发布仓库中配置的支持邮箱联系。继续使用本应用即视为接受本免责声明的全部内容。"
  }
];

// 隐私保护协议：段落 [{ heading, body }]，同步维护于 docs/privacy-policy.md。
const privacyPolicy = [
  {
    heading: "适用范围",
    body: "本协议说明 Feigram Public（下称「本应用」）在自托管或公开发布环境中如何处理数据。本应用支持飞牛 OS / fnOS、Docker、macOS、Windows 与 Android 等部署形态，各形态的数据处理方式一致：数据保存在运行者自有的服务器或设备上。"
  },
  {
    heading: "数据控制者",
    body: "本应用的运行者（即部署者）是实际的数据控制者。若你从第三方平台安装本应用，请以发布者在应用内或仓库中提供的支持邮箱和政策链接为准。开发者不对运行者的数据处理行为承担责任。"
  },
  {
    heading: "我们处理的数据",
    body: "本应用可能在你的服务器或设备本地保存：Feigram 账户名称、显示名、角色、禁用状态和密码哈希；Telegram 账号标签、手机号、用户名、显示名；加密后的 Telegram 会话；聊天列表、消息预览、图片、视频、文件和头像缓存；管理员配置（如公开访问地址、缓存目录、保留天数、公告与发布信息）；服务日志和错误信息。"
  },
  {
    heading: "数据用途",
    body: "上述数据仅用于：登录本应用和管理账户；连接 Telegram 并展示会话、消息和媒体；缓存媒体文件以支持预览、下载和降低重复下载；显示公告与法律文档；排查故障和保障服务安全。"
  },
  {
    heading: "Telegram 数据",
    body: "本应用通过你授权的 Telegram 会话访问 Telegram。Telegram 消息、媒体、群组、频道和联系人数据受 Telegram 自身政策和服务条款约束。本应用不代表 Telegram，也不提供官方 Telegram 服务。"
  },
  {
    heading: "数据存储与加密",
    body: "Telegram 会话使用本地密钥加密后存储；账户密码以 PBKDF2 哈希形式保存，不可逆。媒体缓存按照管理员设置的目录和保留天数自动清理。运行者应妥善保护服务器设备、管理员账户、磁盘权限和备份。"
  },
  {
    heading: "数据共享",
    body: "本应用默认不将本地数据发送给项目开发者。数据仅在你连接 Telegram 时与 Telegram 服务交互。若运行者额外配置代理、反向代理、监控、备份或第三方存储，应由运行者另行告知使用者。"
  },
  {
    heading: "数据保留与删除",
    body: "管理员可设置聊天缓存自动清理天数。删除账户、退出 Telegram 登录或卸载本应用前，运行者应按需清理本地数据目录和备份。退出 Telegram 登录会同时删除服务端保存的会话记录。"
  },
  {
    heading: "你的权利",
    body: "使用者可联系本应用运行者请求查看、删除或更正其账户和本地缓存数据；实际响应方式取决于运行者的部署环境。开发者本身无法访问运行者服务器上的任何数据。"
  },
  {
    heading: "协议更新",
    body: "本协议如有更新，将通过应用内公告提示。继续使用本应用即视为接受更新后的协议内容。如有疑问，请通过应用内配置的支持邮箱联系运行者或开发者。"
  }
];

const announcements = [
  {
    id: "release-2.6.80",
    title: "Feigram 2.6.80 更新",
    version: "2.6.80",
    level: "success",
    createdAt: "2026-12-29T15:43:11.000Z",
    body: [
"管理后台新增「关于我们」页：应用信息、风险与说明提示汇总、免责声明与隐私保护协议",
      "登录面板与服务端设置不再重复展示合规提示，统一收录进「关于我们」",
      "「关于我们」置于管理后台最后一个标签页",
      "「离开后锁定」解锁界面优化：说明文案精简并移至解锁按钮下方",
      "修复桌面构建工作流：main 推送不再误触发，desktop-v* 标签可正常出包"
    ].join("\n")
  },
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
];

function readAbout() {
  return { ...about, version: process.env.APP_VERSION || "", notices, disclaimer, privacyPolicy };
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
