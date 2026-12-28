/* Feigram 官网：中英双语切换 + 深浅主题切换
   语言字典覆盖所有 data-i18n 节点；偏好持久化到 localStorage。 */
(function () {
  "use strict";

  var I18N = {
    en: {
      "nav.features": "Features",
      "nav.interface": "Interface",
      "nav.changelog": "Changelog",
      "nav.deploy": "Deploy",
      "nav.download": "Download",
      "nav.guide": "Guide",
      "nav.help": "Help",

      "hero.badge": "v2.6.78 · Latest release",
      "hero.title1": "The Telegram client",
      "hero.title2": "built for fnOS",
      "hero.sub": "Self-hosted on your FeiNiu NAS: multi-account chats, a media library, silent caching, resumable downloads and app-level diagnostics — all wrapped in a Telegram-native interface.",
      "hero.download": "Download latest FPK",
      "hero.preview": "Live UI preview",
      "hero.group": "Join Telegram group",
      "hero.chip1": "Self-hosted FPK",
      "hero.chip2": "Go native MTProto engine",
      "hero.chip3": "Light & dark themes",
      "hero.chip4": "Free & open source",

      "mock.last1": "Video cached, added to library",
      "mock.last2": "UI_final_draft.mp4 · 86.2 MB",
      "mock.b1": "Got it — big video added to background cache, it lands in the library when done.",
      "mock.b2": "Nice, silent caching keeps the download list clean 👌",
      "mock.float1": "Media Library",
      "mock.float2": "Instant thumbnails · 128 items",
      "mock.float3": "Silent caching",
      "mock.float4": "Straight to library · no download list",

      "feat.eyebrow": "Features",
      "feat.title": "Core features",
      "feat.sub": "A media-first information architecture: chats are the data source, the library is the star.",
      "feat.f1t": "Native MTProto engine",
      "feat.f1d": "Go-powered MTProto download engine: resumable transfers, stall watchdogs with self-healing, adaptive chunk sizing, automatic media-DC fallback and tiered network probing.",
      "feat.f2t": "Media library",
      "feat.f2d": "Photos, videos and files archived in one place: disk-cached thumbnails open instantly, group avatars cached locally for 24h, immersive Lightbox preview.",
      "feat.f3t": "Silent caching",
      "feat.f3d": "Automatic photo and file caching goes straight into the library without touching the download list; manual downloads keep their usual visibility.",
      "feat.f4t": "Download center",
      "feat.f4d": "One unified queue for manual downloads and background caching: live progress and speed, automatic retries, phantom-task cleanup and chunked resume for huge files.",
      "feat.f5t": "Chats & folders",
      "feat.f5d": "Multiple accounts online at once, Telegram folder sync, global search, media groups; t.me links open the right chat in-app and jump straight to the message.",
      "feat.f6t": "Admin console",
      "feat.f6d": "Multi-user management, cache directories, privacy toggles, release announcements and in-app update checks — everything self-hosting needs.",
      "feat.f7t": "Diagnostics & self-healing",
      "feat.f7d": "Three-tier TCP / MTProto / RPC probing, proxy-quality diagnostics with actionable advice, log tail viewer and automatic background task recovery.",
      "feat.f8t": "Polished details",
      "feat.f8d": "Light & dark themes with two accent colors, close-window confirmation, external-link confirmation, responsive desktop / tablet / phone layouts.",

      "ui.eyebrow": "Interface",
      "ui.title": "Interactive UI preview",
      "ui.sub": "This is a real, clickable prototype: switch between Chats / Library / Downloads / Admin, and use its top bar to toggle themes and desktop / tablet / phone layouts.",
      "ui.open": "Open in new tab ↗",
      "ui.h1t": "Chats",
      "ui.h1d": "Telegram-native three-pane layout with a media-first message flow",
      "ui.h2t": "Library",
      "ui.h2d": "Every manual download and silent cache lands here",
      "ui.h3t": "Downloads",
      "ui.h3d": "Unified queue · live progress · silent cache counted separately",
      "ui.h4t": "Admin",
      "ui.h4d": "Accounts, appearance, privacy and runtime diagnostics",

      "log.eyebrow": "Changelog",
      "log.title": "Recent updates",
      "log.v78": "Credential hybrid mode: built-in app credentials ship with the release for zero-config sign-in; fixed QR confirmation going unresponsive and dropping authorizations; removed the account-name input.",
      "log.v73": "Thumbnail FLOOD_WAIT fixed for good: pooled blob connections (one auth export per media DC), account-level flood gate and a ≤3 transfer concurrency cap.",
      "log.v72": "upload.getFile limit-ladder fix, 24h local avatar caching for instant opens, and auto-cache switches now cancel leftover silent tasks when turned off.",
      "log.v71": "Automatic file caching became silent caching: no longer listed in the download center, straight into the library when done (manual actions unaffected).",
      "log.v70": "Silent image caching plus download retry self-healing: metadata is refreshed before retry, recovering every legacy failed task.",
      "log.more": "View all releases →",

      "dep.eyebrow": "Deploy",
      "dep.title": "On your FeiNiu NAS in three steps",
      "dep.sub": "Feigram ships as an FPK package on GitHub Releases; first launch walks you through account setup and Telegram login.",
      "dep.get": "Get the latest FPK",
      "dep.repo": "View source",
      "dep.s1t": "Download the package",
      "dep.s1d": "Grab the latest feigrampub-x.x.x.fpk from GitHub Releases",
      "dep.s2t": "Install on fnOS",
      "dep.s2d": "Install the FPK manually in the FeiNiu OS app center and open the app",
      "dep.s3t": "Sign in to Telegram",
      "dep.s3d": "Create an admin account, add your Telegram account and start using it",

      "nt.eyebrow": "Notice",
      "nt.title": "Important notice",
      "nt.body": "Feigram is a third-party, unofficial Telegram client built for FeiNiu OS / fnOS. It is not affiliated with Telegram, Telegram Messenger Inc. or the FeiNiu team. Enable HTTPS for public deployments, and comply with the Telegram Terms of Service, platform policies and local laws.",

      "ft.tag": "Telegram client · for fnOS",
      "ft.preview": "UI preview",
      "ft.download": "Download",
      "ft.guide": "Guide",
      "ft.help": "Help",
      "ft.copy": "© 2026 Feigram · open-source project (unofficial Telegram client)"
    },
    zh: {
      "nav.features": "功能",
      "nav.interface": "界面",
      "nav.changelog": "更新",
      "nav.deploy": "部署",
      "nav.download": "下载",
      "nav.guide": "使用文档",
      "nav.help": "帮助",

      "hero.badge": "v2.6.78 · 最新发布",
      "hero.title1": "为飞牛 OS 打造的",
      "hero.title2": "Telegram 客户端",
      "hero.sub": "自托管在飞牛 NAS 上：多账号会话、媒体资源库、静默缓存、断点续传下载与应用级诊断——全部装在一套 Telegram 原生设计的界面里。",
      "hero.download": "下载最新 FPK",
      "hero.preview": "查看界面预览",
      "hero.group": "加入 Telegram 群",
      "hero.chip1": "FPK 自托管",
      "hero.chip2": "Go 原生 MTProto 引擎",
      "hero.chip3": "深浅双主题",
      "hero.chip4": "开源免费",

      "mock.last1": "视频缓存完成，已入资源库",
      "mock.last2": "UI_设计稿_终版.mp4 · 86.2 MB",
      "mock.b1": "收到，大视频加入后台缓存了，完成后自动进资源库。",
      "mock.b2": "好的，静默缓存不打扰下载列表 👌",
      "mock.float1": "资源库",
      "mock.float2": "缩略图秒开 · 128 项",
      "mock.float3": "静默缓存",
      "mock.float4": "直入资源库 · 不进下载列表",

      "feat.eyebrow": "Features",
      "feat.title": "核心功能",
      "feat.sub": "以「媒体优先」为核心重构的信息架构：会话是数据源，资源库是主角。",
      "feat.f1t": "原生 MTProto 引擎",
      "feat.f1d": "Go 原生 MTProto 下载引擎：断点续传、断流看门狗自愈、分片自适应缩小、媒体 DC 候选自动降级与分级探测。",
      "feat.f2t": "媒体资源库",
      "feat.f2d": "图片、视频、文件自动归档一处：缩略图磁盘缓存秒开、群组头像 24 小时本地缓存、大图 Lightbox 沉浸预览。",
      "feat.f3t": "静默缓存",
      "feat.f3d": "图片与文件的自动缓存直入资源库，不进下载列表、不产生打扰；手动下载与手动缓存保持原有展示。",
      "feat.f4t": "下载中心",
      "feat.f4d": "手动下载与后台缓存统一队列：实时进度与速度、失败自动重试、幻影任务清理、大文件分片续传。",
      "feat.f5t": "会话与分组",
      "feat.f5d": "多账号同时在线、Telegram 文件夹同步、全局搜索、媒体组展示；t.me 链接在应用内直达对应会话并定位消息。",
      "feat.f6t": "管理后台",
      "feat.f6d": "多用户管理、缓存目录配置、隐私开关、发版公告与应用内更新检测，一切自托管所需尽在掌握。",
      "feat.f7t": "诊断与自愈",
      "feat.f7d": "TCP / MTProto / RPC 三级网络探测、代理质量诊断建议、日志尾部查看、后台任务自动恢复。",
      "feat.f8t": "细节体验",
      "feat.f8d": "深浅双主题 × 双强调色、关闭窗口确认提示、外链二次确认、桌面 / 平板 / 手机三端响应式布局。",

      "ui.eyebrow": "Interface",
      "ui.title": "界面预览 · 可交互",
      "ui.sub": "下面的预览是真实可操作的交互原型：切换会话 / 资源库 / 下载 / 管理四个视图，右上角可切换深浅主题与桌面 / 平板 / 手机布局。",
      "ui.open": "新窗口打开 ↗",
      "ui.h1t": "会话",
      "ui.h1d": "Telegram 原生三栏布局，媒体优先的消息流",
      "ui.h2t": "资源库",
      "ui.h2d": "所有手动下载与静默缓存的媒体归档于此",
      "ui.h3t": "下载中心",
      "ui.h3d": "统一队列 · 实时进度 · 静默缓存独立计数",
      "ui.h4t": "管理后台",
      "ui.h4d": "账号、外观、隐私与运行诊断",

      "log.eyebrow": "Changelog",
      "log.title": "近期更新",
      "log.v78": "登录凭据混合模式：内置应用凭据零配置登录；修复扫码确认后无响应与授权丢失；移除「账号名称」输入框。",
      "log.v73": "缩略图 FLOOD_WAIT 根治：blob 连接池化（每个媒体 DC 只导出一次授权）+ 账号级限流闸门 + 并发闸（≤3）。",
      "log.v72": "upload.getFile limit 档位根治、群组头像 24h 本地缓存秒开、缓存开关关闭即停（自动取消遗留任务）。",
      "log.v71": "文件自动缓存改为静默缓存：不再进入下载列表，完成后直接入资源库（手动操作不受影响）。",
      "log.v70": "图片静默缓存 + 下载任务重试自愈：重试前自动重取元数据，存量失败任务全部恢复。",
      "log.more": "查看全部 Release →",

      "dep.eyebrow": "Deploy",
      "dep.title": "三步装到你的飞牛 NAS",
      "dep.sub": "Feigram 以 FPK 安装包形式发布在 GitHub Releases，安装后首次打开即引导完成 Telegram 账号登录。",
      "dep.get": "获取最新 FPK",
      "dep.repo": "查看源码",
      "dep.s1t": "下载安装包",
      "dep.s1d": "从 GitHub Releases 下载最新 feigrampub-x.x.x.fpk",
      "dep.s2t": "安装到飞牛 OS",
      "dep.s2d": "在 fnOS 应用中心手动安装 FPK 并打开应用",
      "dep.s3t": "登录 Telegram",
      "dep.s3d": "创建管理员账户并添加 Telegram 账号，即刻开始使用",

      "nt.eyebrow": "Notice",
      "nt.title": "重要说明",
      "nt.body": "Feigram 是第三方开发的非官方 Telegram 客户端，仅适用于飞牛 OS / fnOS，不隶属于 Telegram、Telegram Messenger Inc. 或飞牛官方。请在自托管时启用 HTTPS，并遵守 Telegram 服务条款、发布平台规则与所在地法律法规。",

      "ft.tag": "Telegram 客户端 · for fnOS",
      "ft.preview": "界面预览",
      "ft.download": "下载",
      "ft.guide": "使用文档",
      "ft.help": "帮助文档",
      "ft.copy": "© 2026 Feigram · 开源项目（非官方 Telegram 客户端）"
    }
  };

  var state = {
    lang: (document.documentElement.getAttribute("data-lang") || "zh") === "en" ? "en" : "zh",
    theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"
  };

  function applyLang(lang) {
    state.lang = lang;
    document.documentElement.setAttribute("lang", lang === "zh" ? "zh-CN" : "en");
    document.documentElement.setAttribute("data-lang", lang);
    var dict = I18N[lang] || I18N.zh;
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-i18n");
      var val = dict[key];
      if (typeof val === "string") nodes[i].innerHTML = val;
    }
    var toggle = document.getElementById("langToggle");
    if (toggle) toggle.textContent = lang === "zh" ? "EN" : "中文";
    try { localStorage.setItem("feigram.site.lang", lang); } catch (e) {}
    syncPreviewLang(lang);
  }

  // 2.6.73：界面预览双语联动——iframe 未加载完时带 ?lang= 参数加载，
  // 已加载则 postMessage 实时切换（不重载、不丢原型状态）；
  // 「新窗口打开」链接同步带上 ?lang= 参数。
  var previewLoaded = false;
  var previewFrame = document.querySelector(".browser iframe");
  if (previewFrame) previewFrame.addEventListener("load", function () { previewLoaded = true; });
  function syncPreviewLang(lang) {
    if (previewFrame && !previewLoaded) {
      previewFrame.setAttribute("src", "./preview.html?lang=" + lang);
    } else if (previewFrame && previewFrame.contentWindow) {
      try { previewFrame.contentWindow.postMessage({ type: "feigram-preview-lang", lang: lang }, "*"); } catch (e) {}
    }
    var links = document.querySelectorAll('a[href="./preview.html"], a[href^="./preview.html?"]');
    for (var i = 0; i < links.length; i++) {
      links[i].setAttribute("href", "./preview.html?lang=" + lang);
    }
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("feigram.site.theme", theme); } catch (e) {}
  }

  var langBtn = document.getElementById("langToggle");
  if (langBtn) langBtn.addEventListener("click", function () {
    applyLang(state.lang === "zh" ? "en" : "zh");
  });
  var themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.addEventListener("click", function () {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  applyLang(state.lang);
  applyTheme(state.theme);
})();
