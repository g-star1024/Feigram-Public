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
  {
    id: "release-2.6.68",
    title: "Feigram 2.6.68 更新",
    version: "2.6.68",
    level: "success",
    createdAt: "2026-12-22T10:21:17.000Z",
    body: [
"缩略图根治（第二轮）：修复 Go blob 端点对同一连接重复握手的致命缺陷——之前缩略图/媒体请求在首次解析后必报「client already closed」，凡需真实拉取的缩略图（视频光栅图、照片渐进式尺寸）100% 失败 502，资源库整页无图；现在整个请求在单次连接会话内完成，分块共享连接且不再重复解析消息",
      "负缓存纠偏：瞬时错误（连接中断/超时）不再缓存 10 分钟，仅真无缩略图的瓦片才缓存，故障不再被放大成持续失败",
      "新增设置「关闭窗口前确认提示」：开启后在 fnOS 桌面内点击窗口关闭按钮会先弹出确认，防止误关（fnOS 对网页应用不提供最小化到托盘的系统接口，此为宿主能力内最接近的等效行为）"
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
