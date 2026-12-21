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
  {
    id: "release-2.6.59",
    title: "Feigram 2.6.59 更新",
    version: "2.6.59",
    level: "success",
    createdAt: "2026-12-21T09:19:50.000Z",
    body: [
"管理后台紧凑化：卡片行距/内边距/标题间距全面收紧，卡片高度按内容自适应不再等高拉伸留白",
      "页面头部间距统一收敛：下载中心/资源库/管理后台头部与内容区、弹层 tab 间距收紧",
      "会话资料栏改为栅格第三列推挤式展开（对齐设计稿），不再遮挡消息区；移动端保留右侧抽屉并新增滑入动画",
      "资料栏空态占满整行，修复「暂无共享媒体」被网格挤成两列"
    ].join("\n")
  },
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
