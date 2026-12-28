/* Feigram 文档页（使用文档 / 帮助文档）：中英双语切换 + 深浅主题切换 + FAQ 关键词过滤。
   语言偏好与官网首页共用 localStorage 键（feigram.site.lang / feigram.site.theme）。 */
(function () {
  "use strict";

  var I18N = {
    en: {
      /* 导航 / 页脚（两页共用） */
      "nav.features": "Features",
      "nav.changelog": "Changelog",
      "nav.guide": "Guide",
      "nav.help": "Help",
      "nav.download": "Download",
      "ft.tag": "Telegram client · for fnOS",
      "ft.home": "Home",
      "ft.help": "Help",
      "ft.guide": "Guide",
      "ft.download": "Download",
      "ft.copy": "© 2026 Feigram · Open-source project (unofficial Telegram client)",

      /* ===== 使用文档 ===== */
      "g.eyebrow": "User Guide",
      "g.title": "User Guide",
      "g.sub": "The complete walkthrough from installation and sign-in to daily use — applies to v2.6.78 and later.",
      "g.meta.updated": "Updated 2026-12-28",
      "g.toc.install": "Install",
      "g.toc.login": "First sign-in",
      "g.toc.daily": "Daily use",
      "g.toc.library": "Media library",
      "g.toc.download": "Downloads",
      "g.toc.silent": "Silent caching",
      "g.toc.settings": "Settings",
      "g.toc.admin": "Admin console",
      "g.toc.upgrade": "Upgrade",

      "g.install.title": "1. Installation",
      "g.install.sub": "Pick either: the fnOS package (recommended) or any Docker environment.",
      "g.install.fpkt": "Option A: fnOS (FPK package, recommended)",
      "g.install.f1": "Download the package",
      "g.install.f1d": "Grab the latest feigrampub-x.x.x.fpk from GitHub Releases.",
      "g.install.f2": "Manual install",
      "g.install.f2d": "fnOS App Center → Manual install → pick the FPK file and wait for it to finish.",
      "g.install.f3": "Open the app",
      "g.install.f3d": "Open Feigram from the app list to start the sign-in flow.",
      "g.install.dockert": "Option B: Docker",
      "g.install.dockerintro": "One container for always-on service (crash self-healing, auto start). Minimal setup:",
      "g.install.dockerstart": "Start: <code>docker compose up -d</code> · Logs: <code>docker logs feigram</code>.",
      "g.install.envt": "Common environment variables",
      "g.install.th1": "Variable",
      "g.install.th2": "Description",
      "g.install.r1": "Server port, defaults to 3088",
      "g.install.r2": "Proxy for MTProto and media downloads (socks5:// or http://); can also be set in Settings",
      "g.install.r3": "Your own Telegram API credentials (optional since 2.6.78: built-in credentials ship with the release; values saved in Settings always win)",
      "g.install.r4": "Timezone, e.g. Asia/Shanghai",

      "g.login.title": "2. First sign-in",
      "g.login.sub": "Since 2.6.78 the release ships built-in app credentials — no API application needed, sign in right away.",
      "g.login.zeroT": "Zero-configuration sign-in (2.6.78+)",
      "g.login.zeroD": "The app ships credentials applied for under the Feigram name; they live only on your self-hosted server and never reach the browser. You can still switch to your own credentials (my.telegram.org → API development tools) in Settings — values saved there always take precedence.",
      "g.login.adminT": "Step 1: create the admin account",
      "g.login.adminD": "The first launch walks you through creating an admin account (access password). It protects the app and the admin console and is unrelated to Telegram.",
      "g.login.codeT": "Option A: phone code sign-in",
      "g.login.c1": "Add a Telegram account",
      "g.login.c1d": "Click \"Add Telegram account\" and pick \"Sign in with code\".",
      "g.login.c2": "Enter your phone number",
      "g.login.c2d": "International format (e.g. +86…), then click \"Send code\".",
      "g.login.c3": "Enter the code",
      "g.login.c3d": "Type in the code Telegram sends you; if two-step verification is on, continue with your cloud password.",
      "g.login.qrT": "Option B: QR sign-in via the app (recommended)",
      "g.login.q1": "Switch to \"QR sign-in\"",
      "g.login.q1d": "Tabs at the top of the dialog switch between the two methods.",
      "g.login.q2": "Scan with the Telegram app",
      "g.login.q2d": "Telegram app → Settings → Devices → Link Desktop Device, scan the QR and confirm. The QR refreshes automatically — no need to rush.",
      "g.login.q3": "Two-step verification (if enabled)",
      "g.login.q3d": "If a password is requested after confirmation, enter your Telegram cloud password.",
      "g.login.multiT": "Multiple accounts",
      "g.login.multiD": "Sign in to several Telegram accounts at once and switch from the sidebar. Rogue sessions can be terminated in the Telegram app under Settings → Devices.",

      "g.daily.title": "3. Daily use",
      "g.daily.folders": "Chats & folders:",
      "g.daily.foldersD": "Multiple accounts online at once, Telegram folders synced automatically, global search and media group browsing.",
      "g.daily.tme": "t.me links:",
      "g.daily.tmeD": "Links opened inside the app land on the right chat and message — no external hops.",
      "g.daily.lang": "Language:",
      "g.daily.langD": "Switch Chinese/English in Settings; first install follows your system language.",
      "g.daily.theme": "Theme:",
      "g.daily.themeD": "Light/dark switch in Settings (and a quick toggle on mobile), persisted per preference.",

      "g.library.title": "4. Media library",
      "g.library.sub": "Photos, videos and files archived in one place with instantly cached thumbnails.",
      "g.library.thumb": "Instant thumbnails:",
      "g.library.thumbD": "Thumbnails are cached on disk so the library opens with no network wait; group avatars are cached locally for 24 hours.",
      "g.library.lightbox": "Immersive preview:",
      "g.library.lightboxD": "Lightbox photo/video preview with a shortcut back to the originating chat.",
      "g.library.filter": "Sources & filters:",
      "g.library.filterD": "Filter by chat or type (video, photo, file); download tasks link straight to their media.",

      "g.download.title": "5. Download center",
      "g.download.queue": "Unified queue:",
      "g.download.queueD": "Manual downloads and background caching share one queue with live progress and speed.",
      "g.download.resume": "Resumable transfers:",
      "g.download.resumeD": "Large files download in chunks and resume from the breakpoint; failed tasks retry automatically with fresh metadata.",
      "g.download.engine": "Native engine:",
      "g.download.engineD": "The Go MTProto engine ships stall watchdogs with self-healing, adaptive chunk sizing and automatic media-DC fallback.",

      "g.silent.title": "6. Silent caching",
      "g.silent.sub": "Let the library grow on its own without cluttering the download list.",
      "g.silent.body": "With \"auto-cache photos / auto-cache files\" enabled, chat media is cached in the background and lands directly in the library — it never appears in the download list. Turning the switch off stops caching and cancels leftover tasks. Cache directories and retention days are configured in Settings.",

      "g.settings.title": "7. Settings",
      "g.settings.th1": "Setting",
      "g.settings.th2": "Description",
      "g.settings.r1t": "Telegram API credentials",
      "g.settings.r1d": "Built-in credentials are used when left empty; enter your own api_id / api_hash to override — effective immediately after saving",
      "g.settings.r2t": "Network proxy",
      "g.settings.r2d": "Enter an address (e.g. socks5://192.168.1.2:7890) and both MTProto and media downloads go through it; leave empty for direct connection",
      "g.settings.r3t": "Cache directories",
      "g.settings.r3d": "Photo/video/file cache directories and total retention days (1–3650)",
      "g.settings.r4t": "Notifications",
      "g.settings.r4d": "Download completion notifications and content preview",
      "g.settings.r5t": "Privacy",
      "g.settings.r5d": "Open Telegram links in-app, media preview, show sender, and more",
      "g.settings.r6t": "Language / theme",
      "g.settings.r6d": "Chinese / English; light / dark theme",
      "g.settings.r7t": "Runtime log",
      "g.settings.r7d": "App-level diagnostics with one-click copy for issue reports",

      "g.admin.title": "8. Admin console",
      "g.admin.users": "Multi-user:",
      "g.admin.usersD": "Create separate accounts for family or team members; each signs in their own Telegram account with isolated data.",
      "g.admin.ann": "Announcements:",
      "g.admin.annD": "New-release announcements are pinned in-app; update checks are built in.",
      "g.admin.diag": "Diagnostics:",
      "g.admin.diagD": "Account health checks (status, egress, readiness) and native session management.",

      "g.upgrade.title": "9. Upgrade",
      "g.upgrade.fpk": "FPK:",
      "g.upgrade.fpkD": "Install the new FPK over the old one in the App Center; accounts and data are kept.",
      "g.upgrade.docker": "Docker:",
      "g.upgrade.dockerD": "Two commands: <code>docker compose pull && docker compose up -d</code>; volumes are untouched.",
      "g.upgrade.data": "Data safety:",
      "g.upgrade.dataD": "Upgrades only replace the program, never the data directory (FPK volume / host mount). Back up the data directory before major upgrades.",
      "g.more": "Trouble? Check the help docs →",
      "g.helpLink": "Open Help",

      /* ===== 帮助文档 ===== */
      "h.eyebrow": "Help & FAQ",
      "h.title": "Help & FAQ",
      "h.sub": "A troubleshooting handbook from real deployments — search by error text first, then browse by group.",
      "h.meta.updated": "Updated 2026-12-28",
      "h.searchPh": "Search keywords, e.g. QR, proxy, credentials…",
      "h.toc.login": "Sign-in",
      "h.toc.network": "Network & proxy",
      "h.toc.deploy": "Deploy & upgrade",
      "h.toc.download": "Downloads & cache",
      "h.toc.security": "Account & safety",

      "h.login.title": "1. Sign-in issues",
      "h.login.q1": "\"Telegram API credentials are not configured\" and sign-in is blocked?",
      "h.login.q1a1": "Since 2.6.78 the FPK/image ships built-in credentials — sign in directly. Seeing this message means you are on an older release:",
      "h.login.q1s1": "Option 1 (recommended):",
      "h.login.q1s1d": "Upgrade to 2.6.78+ and sign in with zero configuration.",
      "h.login.q1s2": "Option 2:",
      "h.login.q1s2d": "Enter your own credentials in Settings: apply at my.telegram.org → API development tools for an api_id (number) and api_hash (32 chars) — they must be a matching pair.",
      "h.login.q2": "Sign-in fails with API_ID_INVALID?",
      "h.login.q2a": "api_id / api_hash don't match. Verify character by character against the my.telegram.org page — a classic mistake is one digit off in the id (e.g. 8 digits remembered as 9) or a truncated hash. Fix and save again.",
      "h.login.q3": "I confirmed on the Telegram app, but the page never reacts?",
      "h.login.q3a1": "A known 2.6.77 defect (confirmation racing the QR refresh / DC-migration window discarded the authorization). <b>Fixed in 2.6.78</b> — upgrade first.",
      "h.login.q3a2": "If it still happens after upgrading: click \"Regenerate QR\" and try again — no rush, the QR refreshes automatically and polling keeps waiting for the confirmation.",
      "h.login.q3a3": "Also clean your device list: Telegram app → Settings → Devices, terminate sessions left over from debugging.",
      "h.login.q4": "It says \"account already authorized, no need to scan\" yet sign-in never completes?",
      "h.login.q4a": "Same known 2.6.77 issue (an authorized session was dropped midway). Upgrade to 2.6.78: re-initiating QR sign-in adopts a still-valid session automatically, otherwise scan once more.",
      "h.login.q5": "Sending the code / generating the QR fails with \"context deadline exceeded\" or times out?",
      "h.login.q5a1": "The server cannot reach Telegram. Configure a proxy: Settings → Network proxy, e.g. <code>socks5://192.168.1.2:7890</code> (mixed ports of Clash/v2rayN support both socks5 and http).",
      "h.login.q5a2": "For Docker deployments see \"How can a container use the host's proxy\" below.",
      "h.login.q6": "I never receive the Telegram code?",
      "h.login.q6a1": "Check the phone number format (+86…); the code is delivered to the Telegram app chat, not SMS — check the official app.",
      "h.login.q6a2": "Repeated failures trigger official rate limiting — wait a few minutes or switch to QR sign-in.",
      "h.login.q7": "I forgot my two-step verification (cloud) password?",
      "h.login.q7a": "The cloud password belongs to your Telegram account and Feigram cannot recover it. Reset it in the official Telegram app under Privacy & Security → Two-Step Verification using the recovery email/code, then sign in to Feigram with the new password.",

      "h.net.title": "2. Network & proxy",
      "h.net.q1": "How can a Docker container use the proxy on the host?",
      "h.net.q1a1": "Inside the container 127.0.0.1 is not the host — use <code>host.docker.internal</code>:",
      "h.net.q1a2": "Then run <code>docker compose up -d</code> to recreate. The startup log shows \"proxy enabled\" when it works (you can also set it in Settings; saved values win over env vars).",
      "h.net.q1a3": "Note: some proxy apps listen on 127.0.0.1 only — enable \"Allow LAN connections\".",
      "h.net.q2": "How to configure a proxy on the NAS (fnOS)?",
      "h.net.q2a": "Settings → Network proxy, enter the LAN proxy machine (e.g. <code>socks5://192.168.1.2:7890</code>). After saving, both MTProto sign-in and media downloads use it; the diagnostics page shows \"egress: via proxy\".",
      "h.net.q3": "I get API_ID_PUBLISHED_FLOOD?",
      "h.net.q3a": "The api_id in use was publicly leaked and is rate-limited by Telegram. Switch to your own credentials in Settings and never publish your api_hash.",

      "h.dep.title": "3. Deployment & upgrade",
      "h.dep.q1": "How do I keep the service running and auto-recovering after reboot?",
      "h.dep.q1a": "Use Docker with <code>restart: unless-stopped</code>: crashes and machine reboots are self-healing. A temporary <code>APP_PORT=xxx node server</code> process dies with its terminal session and is not suitable for long-term use.",
      "h.dep.q2": "Where is my data stored? Is it lost if I delete the container?",
      "h.dep.q2a": "All state lives in the container's <code>/data</code> (account sessions, download tasks, keys, settings). Mount it to a host directory (<code>volumes: ./data:/data</code>) and deleting/recreating the container loses nothing. FPK data is managed by the fnOS volume and survives over-install upgrades.",
      "h.dep.q3": "How do I upgrade to a new version?",
      "h.dep.q3s1": "FPK:",
      "h.dep.q3s1d": "Over-install the new FPK in the App Center.",
      "h.dep.q3s2": "Docker:",
      "h.dep.q3s2d": "<code>docker compose pull && docker compose up -d</code>.",
      "h.dep.q3a": "Upgrades replace the program only. Instances that signed in before 2.6.78 and hit credential issues become zero-configuration after upgrading.",
      "h.dep.q4": "The port is taken / I want a different port?",
      "h.dep.q4a": "The default port is 3088. For Docker just change the mapping (<code>ports: \"3399:3088\"</code> — any host port); FPK installs set it in app management. The Node service also honors the <code>APP_PORT</code> env var.",
      "h.dep.q5": "How do I report a problem?",
      "h.dep.q5a": "Settings → Runtime log → one-click copy, then submit it with the error message and deployment details (FPK/Docker, version) to GitHub Issues. Docker users can also attach recent <code>docker logs feigram</code> output.",

      "h.dl.title": "4. Downloads & cache",
      "h.dl.q1": "A large download was interrupted — does it start over?",
      "h.dl.q1a": "No. Downloads are chunked with recorded progress; after interruption/failure they retry and resume from the breakpoint. Stall watchdogs self-heal network hiccups and unreachable media DCs fall back automatically.",
      "h.dl.q2": "Disk usage grows too fast — how do I control it?",
      "h.dl.q2a": "Settings lets you configure photo/video/file cache directories and total retention days (expired items are cleaned automatically); you can also switch auto-caching off, which cancels leftover tasks.",
      "h.dl.q3": "On mobile the page overlaps / floating buttons cover content?",
      "h.dl.q3a": "Mobile layout issues (floating buttons, list spacing) were fixed in 2.6.76 — upgrade.",

      "h.sec.title": "5. Account & safety",
      "h.sec.q1": "Does signing in via a third-party client endanger my Telegram account?",
      "h.sec.q1a1": "Feigram's api_hash lives only on your self-hosted server and never reaches the browser. Accounts signed in via third-party clients are automatically observed by Telegram — do not abuse, spam or violate platform rules.",
      "h.sec.q1a2": "Recommendations: sign in only on devices you control; review and terminate unused sessions in the Telegram app under Settings → Devices.",
      "h.sec.q2": "Do I need to keep credentials (api_id/api_hash) secret?",
      "h.sec.q2a1": "Regular users don't deal with credentials since 2.6.78. If you self-apply/override credentials: never publish your api_hash (README, issues, group chats) or you may trigger API_ID_PUBLISHED_FLOOD rate limiting.",
      "h.sec.noticeT": "Important notice",
      "h.sec.noticeD": "Feigram is an unofficial Telegram client developed by a third party and is not affiliated with Telegram or fnOS. Please comply with the Telegram Terms of Service and local laws.",
      "h.more": "First time here? Start with the user guide →",
      "h.guideLink": "Open User Guide"
    }
  };

  function applyLang(lang) {
    document.documentElement.setAttribute("lang", lang === "zh" ? "zh-CN" : "en");
    document.documentElement.setAttribute("data-lang", lang);
    var dict = I18N[lang] || null;
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-i18n");
      var val = dict && dict[key];
      if (typeof val === "string") nodes[i].innerHTML = val;
    }
    // 占位符（帮助页搜索框）
    var phs = document.querySelectorAll("[data-i18n-ph]");
    for (var j = 0; j < phs.length; j++) {
      var pkey = phs[j].getAttribute("data-i18n-ph");
      var pval = dict && dict[pkey];
      if (typeof pval === "string") phs[j].setAttribute("placeholder", pval);
    }
    var toggle = document.getElementById("langToggle");
    if (toggle) toggle.textContent = lang === "zh" ? "EN" : "中文";
    try { localStorage.setItem("feigram.site.lang", lang); } catch (e) {}
  }

  // 语言切换（与官网首页共用偏好）
  var langBtn = document.getElementById("langToggle");
  if (langBtn) langBtn.addEventListener("click", function () {
    var cur = (document.documentElement.getAttribute("data-lang") || "zh") === "en" ? "en" : "zh";
    applyLang(cur === "zh" ? "en" : "zh");
  });

  // 主题切换（与官网首页共用偏好）
  var themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("feigram.site.theme", next); } catch (e) {}
  });

  // FAQ 关键词过滤（仅帮助页有搜索框）
  var search = document.getElementById("faqSearch");
  if (search) {
    search.addEventListener("input", function () {
      var q = search.value.trim().toLowerCase();
      var items = document.querySelectorAll(".faq");
      for (var i = 0; i < items.length; i++) {
        if (!q) { items[i].hidden = false; continue; }
        var text = (items[i].textContent || "").toLowerCase();
        items[i].hidden = text.indexOf(q) === -1;
      }
    });
  }

  applyLang((document.documentElement.getAttribute("data-lang") || "zh") === "en" ? "en" : "zh");
})();
