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
  {
    id: "release-2.6.74",
    title: "Feigram 2.6.74 更新",
    version: "2.6.74",
    level: "success",
    createdAt: "2026-12-23T13:59:52.000Z",
    body: [
"客户端全面支持中英双语：设置中心「外观 → 界面语言」一键切换 中文/English",
      "首次打开按系统/浏览器语言自动选择界面语言，无需安装时选包",
      "设置中心运行日志新增一键复制（复制当前过滤结果到剪贴板）",
      "全应用 400+ 处界面文案双语覆盖（会话、下载中心、资源库、诊断、公告等）"
    ].join("\n")
  },
  {
    id: "release-2.6.73",
    title: "Feigram 2.6.73 更新",
    version: "2.6.73",
    level: "success",
    createdAt: "2026-12-22T23:15:19.000Z",
    body: [
"缩略图 FLOOD_WAIT 根治（blob 连接池化）：媒体 blob 请求不再每条新建连接——跨 DC 读取的连接池按「账号+DC」缓存复用，每个媒体 DC 只导出一次授权；此前资源库一次渲染几十个瓦片就并发几十次授权导出，把账号撞进 FLOOD_WAIT（约 32 分钟），连带下载引擎切 DC4 也失败",
      "账号级限流闸门：撞到 FLOOD_WAIT 后进入保护期，期间缩略图/媒体请求快速返回并标注剩余分钟，不再反复撞限流把惩罚越撞越长；保护期结束自动恢复",
      "账号级并发闸：同一账号媒体/缩略图最多 3 个并发真实传输，其余排队——资源库整页渲染不再形成新连接风暴",
      "下载/缓存策略未变动：断流重试、分片续传、DC 候选降级均保持原样；DC4 恢复可用后跨 DC 下载自动回速"
    ].join("\n")
  },
  {
    id: "release-2.6.72",
    title: "Feigram 2.6.72 更新",
    version: "2.6.72",
    level: "success",
    createdAt: "2026-12-22T13:29:42.000Z",
    body: [
"缩略图 LIMIT_INVALID 根治（第二轮）：upload.getFile 除 4096 对齐外还要求「1MB 能被 limit 整除」——此前末块按 4096 向上取整会落到非法档位（如 28672），表现为部分缩略图确定性 400；现改按 4K~1M 合法档位请求，存量失败瓦片刷新资源库即恢复",
      "群组/用户头像本地缓存：头像成功一次即落盘缓存目录，24h 内零回源秒开；离线或账号未就绪时回退旧头像兜底，不再只剩占位图",
      "缓存开关关闭即停：关闭某类自动缓存开关时，自动取消该会话该类型仍在排队/下载中的静默缓存任务（含此前遗留），「开关没开 = 不缓存」；手动下载/手动缓存不受影响"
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
