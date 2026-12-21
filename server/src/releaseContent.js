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
    id: "release-2.6.58",
    title: "Feigram 2.6.58 更新",
    version: "2.6.58",
    level: "success",
    createdAt: "2026-12-21T09:02:02.000Z",
    body: [
"运行诊断合并去重：顶部统计精简为 版本/运行时间/缓存大小/后台缓存，重复的下载任务数与 Go 服务状态并入下方服务卡；Go 服务卡移除重复版本号",
      "下载中心只保留进行中任务：已完成（手动+缓存）即时移出列表，状态筛选去掉「已完成」",
      "资源库只收录已完成媒体：未下载、缓存中的内容不再展示，完成后自动归档",
      "会话列表 1:1 对齐设计稿：搜索框下横向文件夹筛选 chips（替代竖轨），新增「置顶会话 / 最近会话」分组标题",
      "右侧资料栏 1:1 复刻：头像居中资料头、共享媒体九宫格（查看全部→资源库）、文件列表（下载中心→下载视图）、自动缓存开关",
      "输入栏新增 emoji 选择按钮与面板；会话头成员/订阅者措辞区分频道与群组",
      "切换视图时自动收起资料栏与 emoji 面板，清理文件夹竖轨折叠残留代码"
    ].join("\n")
  },
  {
    id: "release-2.6.57",
    title: "Feigram 2.6.57 更新",
    version: "2.6.57",
    level: "success",
    createdAt: "2026-12-21T07:42:50.000Z",
    body: [
"修复高级设置弹层变形错位：恢复滚动容器，网格行不再被拉伸散开，各 tab 布局紧凑可滚动",
      "删除重复占位：外观 tab（已在设置中心外观卡）、隐私设置 tab（唯一开关并入设置中心隐私与安全卡）",
      "通知权限申请入口移入设置中心；新增 Telegram 链接客户端内打开、群聊显示发言人、聊天文件夹三项开关",
      "高级设置弹层 tab 精简为：账号管理 / 服务端设置 / 运行诊断",
      "清理无引用的首页 Dashboard 占位组件与未使用图标导入"
    ].join("\n")
  },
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
