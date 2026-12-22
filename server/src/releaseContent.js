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
  {
    id: "release-2.6.71",
    title: "Feigram 2.6.71 更新",
    version: "2.6.71",
    level: "success",
    createdAt: "2026-12-22T13:06:43.000Z",
    body: [
"文件静默缓存：文件自动缓存与图片一致，不再进入下载中心列表——照常下载写本地文件夹、完成后直接进资源库；统一队列面板显示「静默缓存 N 项」，手动下载/手动缓存不受影响"
    ].join("\n")
  },
  {
    id: "release-2.6.70",
    title: "Feigram 2.6.70 更新",
    version: "2.6.70",
    level: "success",
    createdAt: "2026-12-22T12:25:56.000Z",
    body: [
"图片静默缓存：图片自动缓存任务不再挤占下载列表——照常下载写本地文件夹、完成后直接进资源库；统一队列面板显示「图片静默缓存 N 项」便于感知，侧栏角标也不再计数",
      "重试自动修复元数据：点「重试/全部重试」前自动重新拉取消息元数据（file_reference 过期续期），存量失败任务（含 2.6.69 之前缺元数据的照片任务）一键重试即可恢复下载"
    ].join("\n")
  },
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
