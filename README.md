# Feigram

**简体中文** | [English](#english)

Feigram 是第三方开发的非官方 Telegram 客户端，支持飞牛 OS / fnOS 原生应用（FPK）与 Docker 两种部署方式，可用于飞牛 NAS 及其他支持 Docker 的 NAS / 服务器。Feigram 不隶属于 Telegram、Telegram Messenger Inc. 或飞牛官方。

当前版本：**2.6.74**

- 官网：<http://feigram.dpdns.org>
- Telegram 群：<https://t.me/feigram>
- 官方仓库：<https://github.com/g-star1024/Feigram-Public>
- Docker 镜像：`ghcr.io/g-star1024/feigram`（amd64 / arm64）

## 功能特性

- **中英双语界面**：设置中心「外观 → 界面语言」一键切换 中文 / English，全应用 400+ 处文案覆盖；首次打开按系统/浏览器语言自动选择，无需安装时选包；服务端错误消息同步返回对应语言。
- 多用户隔离：每个用户账户独立 Telegram session、缓存目录和登录状态。
- Telegram 多账号：支持添加、切换、退出 Telegram 账号，原生 MTProto 单客户端架构。
- 聊天体验：支持私聊、群组、频道、会话搜索、文本发送、站内跳转和返回上层位置。
- Telegram 文件夹：同步 Telegram 聊天文件夹，并在左侧功能栏展示分组。
- 媒体预览：支持图片预览、视频在线播放、视频封面和时长、媒体组网格展示和群组信息侧栏；头像与缩略图多级缓存（头像本地落盘 24h 缓存），大群加载流畅。
- 群组信息面板：成员数 / 媒体统计 / 最近资源本地缓存秒显；按图片、视频、文件浏览资源；已提交缓存的视频带绿色对勾标记。
- 后台自动缓存：群组信息中开启后，自动扫描并缓存本群大于 100MB 的视频（深度翻页覆盖更早历史，单次最多提交 30 个，重复勾选逐轮补齐）。
- 图片/文件静默缓存：自动缓存任务不挤占下载列表，照常落盘并直接进资源库；统一队列面板显示「静默缓存 N 项」。
- 下载中心：展示缓存任务、进度、速度、状态；支持开始（断点续传）、取消、清除列表、删除缓存和完成后播放；失败任务按错误类型自动重试或给出可读原因。
- 资源库：已缓存媒体统一浏览，自动同步外部删除；缩略图带账号级限流保护与并发闸（FLOOD_WAIT 保护期快速返回，不再越撞越长）。
- 运行诊断：健康检查、媒体 DC 连通性探测、缓存速度诊断、日志尾部查看（支持一键复制）、应用内更新检测与更新公告。
- 安全与合规：Telegram session 加密存储，登录限流，验证码请求限流，内置隐私政策和服务条款入口。

## 播放与缓存策略

Feigram 运行在 Web 容器中，和 Telegram 官方桌面客户端不同，无法直接复用官方本地播放器或系统解码栈。当前策略是：

- 默认使用原始视频在线播放，尽量减少等待。
- 图片默认缓存。
- 视频可手动缓存到下载中心，下载完成后优先从本地缓存播放。
- 用户主动下载任务和后台缓存任务由 Go 原生 MTProto 下载引擎处理：断点续传、分片并发、限速、限流精确等待、服务重启或版本升级后自动恢复。
- 浏览器无法解码的视频，可以切换本地播放器模式，或先缓存后用系统播放器打开。

## 飞牛 OS 部署（FPK）

1. 在飞牛 OS 应用中心安装 Feigram Public FPK（可在 [Releases](https://github.com/g-star1024/Feigram-Public/releases) 下载 `feigrampub-<版本>.fpk`）。
2. 打开 Feigram，创建第一个管理员用户账户。
3. 进入管理员后台添加 Telegram 账号。
4. 如需使用自己的 Telegram API 配置，可在「覆盖 API 设置」中填写。
5. 公开部署前请配置 HTTPS，并确认隐私政策、服务条款、支持邮箱和发布说明符合你的发布场景。

## Docker 部署

适用于飞牛 OS 以外的 NAS（群晖、威联通、极空间等）与任意支持 Docker 的环境。镜像为单容器架构（Go 下载器 + Node 网关 + 前端），支持 amd64 / arm64。

### 方式一：docker compose（推荐）

```yaml
# docker-compose.yml
services:
  feigram:
    image: ghcr.io/g-star1024/feigram:latest
    container_name: feigram
    restart: unless-stopped
    ports:
      - "3088:3088"
    environment:
      - TZ=Asia/Shanghai
    volumes:
      - ./data:/data
```

```bash
docker compose up -d
```

### 方式二：docker run

```bash
docker run -d \
  --name feigram \
  --restart unless-stopped \
  -p 3088:3088 \
  -e TZ=Asia/Shanghai \
  -v /volume1/feigram/data:/data \
  ghcr.io/g-star1024/feigram:latest
```

启动后访问 `http://NAS_IP:3088`，首次使用创建管理员账户并添加 Telegram 账号，步骤与 FPK 相同。

**数据持久化**：所有数据（账户、Telegram session、任务记录、下载文件）都在容器的 `/data` 卷内，升级镜像只需保留该卷。常用环境变量（与 FPK 同名约定）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATA_DIR` | `/data` | 数据根目录 |
| `DOWNLOAD_DIR` | `/data/downloads` | 下载落盘目录 |
| `FEIGRAM_DOWNLOADER_PORT` | `3090` | Go 下载器端口（容器内部，一般无需改动） |

如需从源码构建镜像：`docker build -t feigram .`（构建参数 `APP_VERSION` 可注入版本号）。

## 开源依赖与致谢

Feigram 使用和打包了以下主要开源项目：

- React、React DOM、Vite：前端界面和构建。
- Go `gotd/td`：Telegram MTProto 客户端能力（原生单客户端下载引擎）。
- Express、Socket.IO、cors、dotenv、fs-extra、big-integer：后端服务和实时通信。
- lucide-react：界面图标。
- Node.js、Go：运行时与编译工具链。

Telegram 名称、协议和相关商标归其各自权利人所有。Feigram 只是第三方客户端项目，不代表 Telegram 或飞牛官方。

## 文档

- [发布说明](docs/release-notes.md)
- [缓存与下载逻辑](docs/cache-download-logic.md)
- [隐私政策](docs/privacy-policy.md)
- [服务条款](docs/terms-of-service.md)

## 重要声明

Feigram 使用 Telegram 公开协议能力连接 Telegram 服务。使用者需要遵守 Telegram 服务条款、本项目发布平台规则，以及所在地法律法规。请不要将 Feigram 用于任何违法、侵权、骚扰、垃圾信息或规避平台规则的用途。

---

# English

**[简体中文](#feigram)** | English

Feigram is an unofficial Telegram client developed by a third party. It ships as a native fnOS app (FPK) and as a Docker image, and runs on fnOS NAS devices and any other NAS / server that supports Docker. Feigram is not affiliated with Telegram, Telegram Messenger Inc., or fnOS.

Current version: **2.6.74**

- Website: <http://feigram.dpdns.org>
- Telegram group: <https://t.me/feigram>
- Repository: <https://github.com/g-star1024/Feigram-Public>
- Docker image: `ghcr.io/g-star1024/feigram` (amd64 / arm64)

## Features

- **Bilingual UI (Chinese / English)**: switch anytime under Settings → Appearance → Interface Language; 400+ strings localized. The language is auto-detected from your system/browser on first launch — no need to pick a package at install time. Server-side error messages are localized accordingly.
- Multi-user isolation: every user account gets its own Telegram session, cache directory, and login state.
- Multiple Telegram accounts: add, switch, and sign out of Telegram accounts on a native MTProto single-client architecture.
- Chat experience: private chats, groups, channels, chat search, text messaging, in-app link navigation, and back navigation.
- Telegram folders: sync Telegram chat folders and show them as groups in the sidebar.
- Media preview: image previews, in-browser video playback, video covers and durations, media-group grids, and a chat info sidebar; multi-level avatar and thumbnail caching (avatars cached on disk for 24h) keeps large groups smooth.
- Chat info panel: member count / media stats / instant display of recently cached media; browse media as photos, videos, or files; cached videos are marked with a green check.
- Background auto-cache: once enabled per chat, Feigram scans and caches videos larger than 100MB (deep pagination covers older history, up to 30 tasks per round, and repeated toggles fill in the rest).
- Silent photo/file caching: auto-cache tasks no longer clutter the download list — files are written to disk and land directly in the library; the unified queue panel shows "N items silently caching".
- Download center: cache tasks with progress, speed, and status; resume (checkpointed), cancel, clear list, delete cache, and play-on-complete; failed tasks retry by error type or show a readable reason.
- Library: browse all cached media in one place, with automatic sync of external deletions; thumbnails are protected by per-account flood control and a concurrency gate (fast responses during FLOOD_WAIT protection windows).
- Diagnostics: health check, media DC connectivity probes, cache speed diagnostics, log tails (with one-click copy), in-app update checks and release notes.
- Security & compliance: Telegram sessions are encrypted at rest; login and code-request rate limiting; built-in privacy policy and terms of service.

## Playback & caching strategy

Feigram runs in a web container. Unlike the official Telegram desktop client, it cannot reuse the official local player or system decoding stack. The current strategy:

- Stream original videos by default to minimize waiting.
- Images are cached by default.
- Videos can be cached manually via the download center; once downloaded, playback prefers the local cache.
- Both user-initiated downloads and background cache tasks run on the native Go MTProto download engine: checkpointed resume, chunked concurrency, speed limits, precise flood-wait handling, and automatic recovery after restarts or upgrades.
- For videos the browser cannot decode, switch to the local player mode, or cache first and open with a system player.

## Deploy on fnOS (FPK)

1. Install the Feigram Public FPK from the fnOS app center (or download `feigrampub-<version>.fpk` from [Releases](https://github.com/g-star1024/Feigram-Public/releases)).
2. Open Feigram and create the first admin user account.
3. Add your Telegram account from the admin panel.
4. To use your own Telegram API credentials, fill them in under "Override API settings".
5. Before deploying publicly, configure HTTPS and make sure the privacy policy, terms of service, support email, and release notes match your distribution scenario.

## Docker deployment

For NAS devices other than fnOS (Synology, QNAP, Zspace, etc.) and any Docker-capable environment. The image is a single container (Go downloader + Node gateway + frontend), amd64 / arm64.

### Option 1: docker compose (recommended)

```yaml
# docker-compose.yml
services:
  feigram:
    image: ghcr.io/g-star1024/feigram:latest
    container_name: feigram
    restart: unless-stopped
    ports:
      - "3088:3088"
    environment:
      - TZ=Asia/Shanghai
    volumes:
      - ./data:/data
```

```bash
docker compose up -d
```

### Option 2: docker run

```bash
docker run -d \
  --name feigram \
  --restart unless-stopped \
  -p 3088:3088 \
  -e TZ=Asia/Shanghai \
  -v /volume1/feigram/data:/data \
  ghcr.io/g-star1024/feigram:latest
```

Then visit `http://NAS_IP:3088`. First-time setup (create the admin account, add a Telegram account) is the same as the FPK flow.

**Data persistence**: all data (accounts, Telegram sessions, task records, downloaded files) lives in the container's `/data` volume — keep that volume across image upgrades. Common environment variables (same names as the FPK convention):

| Variable | Default | Description |
|---|---|---|
| `DATA_DIR` | `/data` | Data root directory |
| `DOWNLOAD_DIR` | `/data/downloads` | Download directory |
| `FEIGRAM_DOWNLOADER_PORT` | `3090` | Go downloader port (internal; rarely changed) |

To build the image from source: `docker build -t feigram .` (build arg `APP_VERSION` injects the version).

## Open-source dependencies & credits

Feigram uses and bundles the following major open-source projects:

- React, React DOM, Vite — frontend UI and build tooling.
- Go `gotd/td` — Telegram MTProto client capabilities (native single-client download engine).
- Express, Socket.IO, cors, dotenv, fs-extra, big-integer — backend services and realtime communication.
- lucide-react — UI icons.
- Node.js, Go — runtimes and toolchains.

The Telegram name, protocol, and related trademarks belong to their respective owners. Feigram is a third-party client project and does not represent Telegram or fnOS.

## Documentation

- [Release notes](docs/release-notes.md)
- [Caching & download logic](docs/cache-download-logic.md)
- [Privacy policy](docs/privacy-policy.md)
- [Terms of service](docs/terms-of-service.md)

## Important notice

Feigram connects to Telegram using its public protocol capabilities. Users must comply with the Telegram Terms of Service, the rules of the platforms where this project is distributed, and local laws and regulations. Do not use Feigram for anything illegal, infringing, harassing, spammy, or in violation of platform rules.
