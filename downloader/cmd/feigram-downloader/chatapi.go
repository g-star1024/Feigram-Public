package main

// M4.2 · Go Telegram Core 聊天/文件夹/消息/头像 API
//
// 把 Node 侧 GramJS 的会话（dialogs）、文件夹（dialog filters）、消息历史（history）、
// 头像（profile photo）与 peer 解析能力平移到 Go 原生 MTProto，使已迁移到 Go 的账号
// （authMode=native）在无 GramJS 客户端的前提下仍可浏览聊天与读取媒体元数据。
//
// 路由（挂载在既有 3090 mux 的 /api/accounts/ 子树下，GET）：
//   GET /api/accounts/{accountID}/dialogs?userId=&limit=&query=   -> 会话列表
//   GET /api/accounts/{accountID}/folders?userId=                 -> 文件夹（含归属 chatIds）
//   GET /api/accounts/{accountID}/messages?userId=&peer=&limit=&before=&around=
//   GET /api/accounts/{accountID}/avatar?userId=&peer=            -> image/jpeg 二进制
//   GET /api/accounts/{accountID}/peer?userId=&peer=              -> peer 元数据（含 accessHash）
//
// 输出 JSON 字段与 Node telegramService 的 serializeEntity/serializeMessage/
// serializeDialogFilterShallow 保持一致，便于 Node 网关直接透传、UI 行为不变（铁律 3）。

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gotd/td/telegram"
	"github.com/gotd/td/tg"
)

const (
	defaultChatDialogLimit = 200
	// maxChatDialogLimit 是「会话列表总量」上限（客户端可见条数），不是单次 RPC 的
	// 可拉取量——MTProto 对 messages.getDialogs 的单页 limit 硬上限是 100，
	// 传 500 服务端也只返回 100 条（R4.36 实证：此前把两者混为一谈，导致
	// 每次都只拿到前 100 个会话，第 100 条之后的群组在列表里永不出现，
	// 深翻分页也因「返回 100 < 500」被误判为已到列表末尾而从未真正翻页）。
	// R4.52：500 → 2000——分页深翻能力（30 轮×100=3000）本就充足，但「会话
	// 总量」上限仍停在 500：用户实测服务端 545 条会话只显示 500 条（R4.42 修的
	// 是「如实报告截断」，本条放开截断本身）。
	maxChatDialogLimit = 2000
	// dialogPageSize 是单次 messages.getDialogs 的请求页大小，必须 ≤ Telegram
	// 的硬上限 100，否则无法区分「本页已到末尾」与「服务端截断」。
	dialogPageSize = 100
	// nativeDialogPageRounds 是单个文件夹最多翻多少页（100×30 = 3000 会话）。
	nativeDialogPageRounds = 30
	// nativeDialogFloodWaitMax 是「翻页途中允许等待的限流上限（秒）」。超过就判定
	// 账号正被重度限流，不再干等，直接返回部分列表并明确标注不完整。
	nativeDialogFloodWaitMax = 30
	// nativeDialogPageGap 是页间小间隔：连发 getDialogs 会自造限流（2.6.16 实测
	// 5 页连发触发 FLOOD_WAIT(24)，恰好把最后一页打掉、列表被截断）。
	nativeDialogPageGap     = 200 * time.Millisecond
	defaultChatMessageLimit = 50
	maxChatMessageLimit     = 200
	// chatHistoryServerLimit 是 messages.getHistory 单次 RPC 的**硬上限**：
	// Telegram 官方 offsets 文档（core.telegram.org/api/offsets）明确
	// 「limit … typically between 1 and 100」，超过 100 一律按 100 回。
	// R4.71 根因：此前把 maxChatMessageLimit(200) 当作「单次可拉取量」直接透传给
	// 服务端，服务端只回 100 条 → 调用方「本页不满一页 = 已到历史尽头」的判定在
	// **第 1 页**即误判（用户实测 2.6.47：35328 个视频的群，后台缓存扫描永远只扫
	// 1 页 100 条消息、重复点击零新增）。与 R4.36 的会话列表单页上限同源，
	// 属同一类根因的第二次出现——「单页上限 ≠ 总量上限」。
	chatHistoryServerLimit = 100
	// nativeMessagePageRounds 是单次 /messages 请求内部最多翻多少页
	// （100 × 20 = 2000 条原始条目），用于把「调用方请求量」如实兑现。
	nativeMessagePageRounds = 20
	// nativeMessagePageGap 是页间小间隔：连发 getHistory 会自造限流
	// （同 nativeDialogPageGap 的教训：5 页连发触发过 FLOOD_WAIT(24)）。
	nativeMessagePageGap = 150 * time.Millisecond
	avatarChunkSize      = 256 * 1024
	maxAvatarBytes       = 8 * 1024 * 1024
	chatQueryTimeout     = 60 * time.Second
)

// nativePeerInfo 描述一个 Telegram peer 的最小可用元数据。
// AccessHash 是解析 InputPeer/InputChannel 的必备材料（M3.2 依赖此项）。
type nativePeerInfo struct {
	PeerID     string `json:"peerId"`
	Type       string `json:"type"`
	ID         string `json:"id"`
	AccessHash string `json:"accessHash"`
	Title      string `json:"title"`
	Username   string `json:"username"`
	Kind       string `json:"kind"`
	PhotoID    int64  `json:"photoId"`
	HasPhoto   bool   `json:"hasPhoto"`
	Bot        bool   `json:"bot"`
	Contact    bool   `json:"contact"`
}

var (
	nativePeerIndexMu sync.Mutex
	nativePeerIndex   = map[string]map[string]nativePeerInfo{}
	// R4.30：peer 索引落盘路径。空表示未初始化（单元测试），不读写磁盘。
	nativePeerIndexFile string
)

// initNativePeerIndexStore 绑定落盘路径并加载历史索引。
// R4.30：peer 索引此前是纯内存结构，服务重启即清空——下载任务刷新
// file_reference 时找不到频道 accessHash（会话深翻也未必救得回来），
// 表现为「找不到会话 Channel:xxx」终态失败。现在索引随更新写盘、启动加载。
func initNativePeerIndexStore(dataDir string) {
	nativePeerIndexMu.Lock()
	defer nativePeerIndexMu.Unlock()
	nativePeerIndexFile = filepath.Join(dataDir, "native-peer-index.json")
	raw, err := os.ReadFile(nativePeerIndexFile)
	if err != nil {
		return // 首次启动无文件属正常
	}
	var stored map[string]map[string]nativePeerInfo
	if json.Unmarshal(raw, &stored) != nil {
		log.Printf("native peer index 文件损坏，忽略重建：%s", nativePeerIndexFile)
		return
	}
	for key, entries := range stored {
		current := nativePeerIndex[key]
		if current == nil {
			current = map[string]nativePeerInfo{}
			nativePeerIndex[key] = current
		}
		for id, info := range entries {
			current[id] = info
		}
	}
	total := 0
	for _, entries := range nativePeerIndex {
		total += len(entries)
	}
	log.Printf("native peer index 已从磁盘恢复（%d 个账号，%d 个 peer）", len(stored), total)
}

// persistNativePeerIndexLocked 把内存索引快照写盘（调用方须持 nativePeerIndexMu）。
// 原子写：临时文件 + rename，避免写一半崩溃留下损坏 JSON。
func persistNativePeerIndexLocked() {
	if nativePeerIndexFile == "" || len(nativePeerIndex) == 0 {
		return
	}
	snapshot := make(map[string]map[string]nativePeerInfo, len(nativePeerIndex))
	for key, entries := range nativePeerIndex {
		inner := make(map[string]nativePeerInfo, len(entries))
		for id, info := range entries {
			inner[id] = info
		}
		snapshot[key] = inner
	}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return
	}
	tmp := nativePeerIndexFile + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		log.Printf("native peer index 写盘失败：%v", err)
		return
	}
	if err := os.Rename(tmp, nativePeerIndexFile); err != nil {
		log.Printf("native peer index 落盘失败：%v", err)
	}
}

func nativePeerIndexKey(userID, accountID string) string {
	return nativeAccountKey(userID, accountID)
}

func storeNativePeerIndex(userID, accountID string, index map[string]nativePeerInfo) {
	if len(index) == 0 {
		return
	}
	nativePeerIndexMu.Lock()
	defer nativePeerIndexMu.Unlock()
	key := nativePeerIndexKey(userID, accountID)
	current := nativePeerIndex[key]
	if current == nil {
		current = map[string]nativePeerInfo{}
		nativePeerIndex[key] = current
	}
	for id, info := range index {
		if existing, ok := current[id]; ok && info.AccessHash == "" && existing.AccessHash != "" {
			continue
		}
		current[id] = info
	}
	persistNativePeerIndexLocked()
}

func loadNativePeerIndex(userID, accountID string) map[string]nativePeerInfo {
	nativePeerIndexMu.Lock()
	defer nativePeerIndexMu.Unlock()
	current := nativePeerIndex[nativePeerIndexKey(userID, accountID)]
	out := make(map[string]nativePeerInfo, len(current))
	for id, info := range current {
		out[id] = info
	}
	return out
}

// handleAccountAPI 是 /api/accounts/ 子树的统一入口。
// 精确路径 /api/accounts/migrate 由 mux 优先匹配，不会进入这里。
// M4.3：写路径（send/button）接受 POST，详情（details）沿用 GET，其余只读动作保持 GET。
// 这样 Node 网关无需为写操作单独开一套端口或鉴权。
func (a *App) handleAccountAPI(w http.ResponseWriter, r *http.Request) {
	rest := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/accounts/"), "/")
	segments := strings.Split(rest, "/")
	accountID, err := url.PathUnescape(segments[0])
	if err != nil || accountID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少账号 ID"})
		return
	}
	action := ""
	if len(segments) > 1 {
		action = segments[1]
	}
	// M4.1：blob 走二进制直出（支持 Range），不进入 JSON 分支。
	switch action {
	case "dialogs", "folders", "messages", "media", "avatar", "peer", "blob", "details", "resolve", "search":
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "GET required"})
			return
		}
	case "send", "button":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown account action: " + action})
		return
	}

	query := r.URL.Query()
	account, err := a.resolveChatAccount(query.Get("userId"), accountID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	apiHash, err := a.nativeAPIHash(account)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	// R4.54：JSON 查询类动作（含 send/button/details/avatar）全部复用账号常驻连接，
	// 免去每请求 TCP+握手与并发新连接风暴；blob 长传输保留每请求独立连接，
	// 避免大流量挤占共享连接。
	var client *telegram.Client
	var runner chatRunner
	if action == "blob" {
		client, err = a.newTelegramClient(account, apiHash)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		// R4.55：修复自引用闭包（runner 调 runner = 无限递归）。blob 走
		// serveNativeMediaBlob 直传 client，此 runner 仅作兜底不被常规路径触达。
		perRequestRunner := a.runNativeChatQuery
		runner = func(ctx context.Context, fn func(context.Context, *tg.Client) (any, error)) (any, error) {
			return perRequestRunner(ctx, client, fn)
		}
	} else {
		runner, err = a.pooledChatRunner(account, apiHash)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": compactError(err)})
			return
		}
	}

	// M4.3：写路径（send/button）与会话详情（details）转交 chatwrite.go，
	// 它自带超时控制与 JSON body 解析，避免在此处重复分支。
	// M4.4：链接解析（resolve）与全局搜索（search）转交 chatsearch.go。
	if action == "send" || action == "button" || action == "details" {
		a.handleAccountWrite(w, r, action, account, runner, r.URL.Query())
		return
	}
	if action == "resolve" || action == "search" {
		a.handleAccountSearch(w, r, action, account, runner, r.URL.Query())
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), chatQueryTimeout)
	defer cancel()

	switch action {
	case "dialogs":
		limit := clampChatLimit(query.Get("limit"), defaultChatDialogLimit, maxChatDialogLimit)
		includeArchived := query.Get("includeArchived") == "1" || query.Get("includeArchived") == "true"
		// R4.55①：走 single-flight + 30s TTL 缓存——并发的 /api/chats 与
		// folders 的全量重拉共享同一次分页拉取（2.6.32 实测一次打开并发 2~3 遍
		// 全量拉取把列表拖到超时）。
		items, err := runner(ctx, func(ctx context.Context, api *tg.Client) (any, error) {
			return a.cachedNativeDialogs(ctx, api, account, limit, query.Get("query"), includeArchived)
		})
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": compactError(err)})
			return
		}
		writeJSON(w, http.StatusOK, items)
	case "folders":
		items, err := runner(ctx, func(ctx context.Context, api *tg.Client) (any, error) {
			return a.fetchNativeFolders(ctx, api, account)
		})
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": compactError(err)})
			return
		}
		writeJSON(w, http.StatusOK, items)
	case "messages":
		peer := query.Get("peer")
		if peer == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 peer 参数"})
			return
		}
		limit := clampChatLimit(query.Get("limit"), defaultChatMessageLimit, maxChatMessageLimit)
		before := intFromQuery(query.Get("before"))
		around := intFromQuery(query.Get("around"))
		items, err := runner(ctx, func(ctx context.Context, api *tg.Client) (any, error) {
			return a.fetchNativeMessages(ctx, api, account, peer, limit, before, around)
		})
		if err != nil {
			status := http.StatusBadGateway
			if strings.Contains(err.Error(), "找不到会话") {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]string{"error": compactError(err)})
			return
		}
		writeJSON(w, http.StatusOK, items)
	case "media":
		peer := query.Get("peer")
		if peer == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 peer 参数"})
			return
		}
		limit := clampChatLimit(query.Get("limit"), 30, maxChatMessageLimit/4)
		before := intFromQuery(query.Get("before"))
		items, err := runner(ctx, func(ctx context.Context, api *tg.Client) (any, error) {
			return a.fetchNativeMedia(ctx, api, account, peer, limit, before)
		})
		if err != nil {
			status := http.StatusBadGateway
			if strings.Contains(err.Error(), "找不到会话") {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]string{"error": compactError(err)})
			return
		}
		writeJSON(w, http.StatusOK, items)
	case "peer":
		peer := query.Get("peer")
		if peer == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 peer 参数"})
			return
		}
		info, err := runner(ctx, func(ctx context.Context, api *tg.Client) (any, error) {
			return a.resolveNativePeer(ctx, api, account, peer)
		})
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": compactError(err)})
			return
		}
		writeJSON(w, http.StatusOK, info)
	case "avatar":
		data, err := a.pooledChatAvatar(ctx, account, apiHash, query.Get("peer"))
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": compactError(err)})
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "private, max-age=86400")
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		_, _ = w.Write(data)
	case "blob":
		// 媒体字节流耗时远长于一次聊天查询，换成独立超时后再交给专用处理器。
		cancel()
		a.serveNativeMediaBlob(w, r, client, account, query)
	}
}

// runNativeChatQuery 在一次 gotd 会话内执行查询，避免重复握手。
func (a *App) runNativeChatQuery(ctx context.Context, client *telegram.Client, fn func(context.Context, *tg.Client) (any, error)) (any, error) {
	var (
		out any
		err error
	)
	runErr := client.Run(ctx, func(ctx context.Context) error {
		out, err = fn(ctx, client.API())
		return err
	})
	if runErr != nil {
		if err == nil {
			err = runErr
		}
		return nil, classifyNativeReadError(runErr)
	}
	return out, nil
}

// resolveChatAccount 按 userId+accountId 定位 Go 原生账号；userId 缺省时回退到唯一匹配账号。
func (a *App) resolveChatAccount(userID, accountID string) (NativeAccount, error) {
	a.mu.Lock()
	account, err := a.resolveChatAccountLocked(userID, accountID)
	a.mu.Unlock()
	if err != nil {
		// 业务请求撞到「有会话但未就绪」的账号时顺手补一次健康检查（带冷却去重），
		// 避免代理恢复后账号还要等最长 30 分钟的定时巡检才能自愈。
		a.maybeRecheckNotReadyAccount(userID, accountID)
	}
	return account, err
}

// notReadyAccountError 构造「账号未就绪」错误。failed 状态时必须附带健康检查
// 落库的真实原因（account.Error），否则用户只看到状态词，无从判断是代理不通、
// DC 超时还是 session 失效——R4.16：这是 2.5.0 实测「会话列表不恢复却看不到为什么」的根因。
func notReadyAccountError(accountID string, account *NativeAccount) error {
	message := fmt.Sprintf("Go 原生账号 %s 尚未就绪（%s），请先完成登录或健康检查", accountID, coalesce(account.Status, "unknown"))
	if strings.TrimSpace(account.Status) == "failed" {
		if reason := strings.TrimSpace(account.Error); reason != "" {
			message += "：" + reason
		}
	}
	return errors.New(message)
}

func (a *App) resolveChatAccountLocked(userID, accountID string) (NativeAccount, error) {
	if userID != "" {
		account := a.native[nativeAccountKey(userID, accountID)]
		if account != nil {
			if account.Session == "" || !account.Ready {
				return NativeAccount{}, notReadyAccountError(accountID, account)
			}
			return *account, nil
		}
	}
	var fallback *NativeAccount
	for _, account := range a.native {
		if account.AccountID != accountID {
			continue
		}
		if fallback == nil || (account.Ready && !fallback.Ready) {
			fallback = account
		}
	}
	if fallback == nil {
		return NativeAccount{}, fmt.Errorf("Go 原生账号 %s 未注册，请先登录或迁移", accountID)
	}
	if fallback.Session == "" || !fallback.Ready {
		return NativeAccount{}, notReadyAccountError(accountID, fallback)
	}
	return *fallback, nil
}

// --- 会话列表 -------------------------------------------------------------

func (a *App) fetchNativeDialogs(ctx context.Context, api *tg.Client, account NativeAccount, limit int, query string, includeArchived bool) ([]map[string]any, error) {
	items := []map[string]any{}
	index := map[string]nativePeerInfo{}
	seen := map[string]bool{}
	normalized := strings.ToLower(strings.TrimSpace(query))
	if limit <= 0 {
		limit = defaultChatDialogLimit
	}
	if limit > maxChatDialogLimit {
		limit = maxChatDialogLimit
	}
	// R4.36：带查询词时要扫描更多会话才可能命中（返回条数仍以 limit 封顶）。
	scanLimit := limit
	if normalized != "" {
		scanLimit = maxChatDialogLimit
	}

	for _, folderID := range dialogFolderIDs(includeArchived) {
		var offsetPeer tg.InputPeerClass = &tg.InputPeerEmpty{}
		offsetID := 0
		// offsetDate 必须与 offsetID/offsetPeer 同步推进，见下方 request 构造处注释。
		offsetDate := 0
		scanned := 0
		serverTotal := 0
		// partial 记录「本次列表是残缺的」——中断时必须显式标注，避免上层
		// 把截断列表当成完整列表（静默降级比报错更难排查）。
		partial := false
		// R4.42：sawFullList 记录「服务端直接给了完整列表」（messages.dialogs，
		// 非分片形态）——只有它或「已扫描条数 ≥ 服务端上报总数」才能声称完整。
		// 此前这里还有一个 truncated 标志，用「去重后条数 ≥ 扫描上限」来推断
		// 是否被截断；那个判据在有重复项时必然失效（见下方收尾处的说明），已删除。
		sawFullList := false
		// R4.36 根因修复：此前只发一次 messages.getDialogs（Limit=limit）就收工，
		// 而 MTProto 单页硬上限是 100——服务端只回 100 条，第 100 条之后的会话
		// （大量群组）在列表里永不出现，深翻分页也因「返回 < 请求量」误判到底。
		// 现在按 offset_peer + offset_id 真分页累加，直到达到上限或列表末尾。
		for page := 0; page < nativeDialogPageRounds && scanned < scanLimit && len(items) < limit; page++ {
			pageSize := dialogPageSize
			if remain := scanLimit - scanned; remain < pageSize {
				pageSize = remain
			}
			request := &tg.MessagesGetDialogsRequest{
				OffsetPeer: offsetPeer,
				OffsetID:   offsetID,
				// R4.39 根因修复：offset_date 在 TL 里是**无条件字段**（gotd 生成的
				// EncodeBare 里 `b.PutInt(g.OffsetDate)` 没有任何 flag 守卫），而官方
				// dialogs.Iterator（telegram/query/dialogs/iter.go:153-164）每页都会把
				// 它设成「上一页最后一条消息的日期」。此前我们只传 offset_peer +
				// offset_id 而 offset_date 恒为 0，服务端拿 (date=0, id, peer) 定位不到
				// 「上一页末尾」这个位置，于是又从列表开头重发 → 页与页大面积重叠：
				// 2.6.16 实测 4 页共取回 400 条，按 peer 去重后只剩 102 条，用户看到
				// 的群组列表自然「还是不全」。
				OffsetDate: offsetDate,
				Limit:      pageSize,
			}
			if folderID > 0 {
				request.SetFolderID(folderID)
			}
			result, err := api.MessagesGetDialogs(ctx, request)
			if err != nil {
				// R4.37：真分页后一次拉取要串行多页 RPC，代理抖动会让中间某页
				// 失败——此前 folder 0 任何一页失败就整单报废（2.6.14 实测
				// listNativeChats 直接报错、前端列表全空）。
				// R4.39：遇限流不再直接放弃翻页——几十秒的 FLOOD_WAIT 等一等就能
				// 接着翻；此前第 5 页 FLOOD_WAIT(24) 直接收工，列表被永久截断成
				// 已拉取的部分（2.6.16 实测）。
				if wait := floodWaitFromError(err); wait > 0 && wait <= nativeDialogFloodWaitMax {
					log.Printf("chatapi: 会话列表第 %d 页遇限流 FLOOD_WAIT(%d)，等待后继续翻页", page+1, wait)
					if sleepErr := sleepCtx(ctx, time.Duration(wait)*time.Second); sleepErr != nil {
						partial = true
						break
					}
				}
				retried, retryErr := api.MessagesGetDialogs(ctx, request)
				if retryErr != nil {
					if folderID == 0 && len(items) == 0 && page == 0 {
						return nil, fmt.Errorf("获取会话列表失败：%w", retryErr)
					}
					partial = true
					if folderID == 0 {
						log.Printf("chatapi: 会话列表【不完整】——folder %d 第 %d 页拉取失败（已重试），仅返回已拉取的 %d 条（服务端共计 %d 条）：%v", folderID, page+1, len(items), serverTotal, retryErr)
					} else {
						log.Printf("chatapi: archived dialogs 【incomplete】folder %d page %d for %s/%s: %v", folderID, page+1, account.UserID, account.AccountID, retryErr)
					}
					break
				}
				result = retried
			}
			dialogs, messages, chats, users, ok := flattenNativeDialogs(result)
			if !ok {
				break
			}
			total, complete, hasTotal := nativeDialogTotal(result)
			if hasTotal {
				serverTotal = total
			}
			for id, info := range indexNativePeers(users, chats) {
				index[id] = info
			}
			lastMessages := lastMessageByID(messages)
			// 分页游标统一由 nextDialogCursor 计算（与 gotd 官方 dialogs.Iterator 同算法）：
			// 取「本页最后一个可解析会话」的 input peer + 其 top message 的 ID 与日期。
			// 拿不到就到此为止，避免盲目空翻。
			pageDialogs := 0
			itemsBefore := len(items)
			for _, entry := range dialogs {
				dialog, ok := entry.(*tg.Dialog)
				if !ok || dialog == nil {
					continue
				}
				pageDialogs++
				peerID := peerIDFromPeerClass(dialog.Peer)
				if peerID == "" || seen[peerID] {
					continue
				}
				folder, _ := dialog.GetFolderID()
				info := index[peerID]
				item := map[string]any{
					"id":          peerID,
					"rawId":       info.ID,
					"accessHash":  info.AccessHash,
					"title":       chatTitle(info, peerID),
					"username":    info.Username,
					"type":        info.Kind,
					"avatarKey":   peerID,
					"folderId":    folder,
					"folderIds":   folderIDs(folder),
					"unreadCount": dialog.UnreadCount,
					"pinned":      dialog.Pinned,
					"archived":    folder == 1,
					"muted":       nativeDialogMuted(dialog),
					"bot":         info.Bot,
					"contact":     info.Contact,
					"lastMessage": nil,
				}
				if message := lastMessages[dialog.TopMessage]; message != nil {
					item["lastMessage"] = serializeNativeMessage(message, index)
				}
				if normalized == "" || chatMatchesQuery(item, normalized) {
					items = append(items, item)
				}
				seen[peerID] = true
			}
			scanned += pageDialogs
			cursor := nextDialogCursor(dialogs, index, lastMessages)
			// 逐页诊断日志（R4.39 新增）：下一页到底有没有真的翻出去，看这一行就够了
			// ——「返回 100 / 新增 3」就是游标没前进的指纹。
			log.Printf("chatapi: 会话列表 folder %d 第 %d 页：请求 %d / 返回 %d / 新增 %d / 累计 %d（服务端共计 %d，游标 date=%d id=%d 可续翻=%v）",
				folderID, page+1, pageSize, pageDialogs, len(items)-itemsBefore, len(items), serverTotal, cursor.Date, cursor.ID, cursor.OK)
			// 终止条件（R4.39 起以服务端 ReportedCount 为准，不再用「本页不满一页」猜）：
			//   ① 本页 0 条 = 确实到列表末尾；
			//   ② 服务端直接给了完整列表（messages.dialogs，非 slice）；
			//   ③ 已取满服务端 ReportedCount。
			if pageDialogs == 0 || complete || (serverTotal > 0 && scanned >= serverTotal) {
				sawFullList = complete
				break
			}
			//   ④ 拿不到可续翻的游标（实体缺 accessHash）→ 无法判断还有没有更多，
			//      按「不完整」处理：不能一边翻不动一边对外声称列表已完整。
			if !cursor.OK {
				partial = true
				log.Printf("chatapi: 会话列表 folder %d 第 %d 页拿不到续翻游标（实体缺 accessHash），无法确认是否已到末尾——按不完整处理", folderID, page+1)
				break
			}
			offsetPeer, offsetID, offsetDate = cursor.Peer, cursor.ID, cursor.Date
			// 页间小间隔：连发 getDialogs 会自造限流（2.6.16 实测 5 页连发触发
			// FLOOD_WAIT(24)，恰好把最后一页打掉）。
			if sleepErr := sleepCtx(ctx, nativeDialogPageGap); sleepErr != nil {
				partial = true
				break
			}
		}
		// 收尾必须把「完整/截断/不完整」说清楚——静默返回一个短列表是上一版最大的坑。
		//
		// R4.42：完整性判定必须比较「**已扫描条数** vs 服务端上报总数」。
		// 此前写的是 `truncated && len(items) >= limit`，但 len(items) 是**按 peer
		// 去重后**的条数、limit 是**扫描上限**——只要翻页过程中出现重复项，
		// 去重后就必然小于 limit，截断分支落空、掉进 else 打印「完整拉取完成」。
		// 2.6.18 实测就是这样报出「完整拉取完成：494 条（服务端共计 545 条）」
		// 这种自相矛盾的一行，用户据此以为列表是全的。
		stopFolders := false
		switch classifyDialogFetch(scanned, serverTotal, sawFullList, partial) {
		case outcomePartial:
			log.Printf("chatapi: 会话列表 folder %d 为【不完整列表】：已返回 %d 条（服务端共计 %d 条），下次拉取会重新分页获取", folderID, len(items), serverTotal)
			// 已经翻不动了（限流/传输失败），再拉下一个文件夹只会加重限流，直接收工。
			stopFolders = true
		case outcomeComplete:
			log.Printf("chatapi: 会话列表 folder %d 完整拉取完成：%d 条（已扫描 %d 条，服务端共计 %d 条）", folderID, len(items), scanned, serverTotal)
		case outcomeTruncated:
			log.Printf("chatapi: 会话列表 folder %d 为【不完整列表】（受单次扫描上限 %d 条限制）：已扫描 %d 条、去重后返回 %d 条（服务端共计 %d 条）——缺少的群组属于列表截断而非同步失败，可提高上限或先缩小查询范围重试", folderID, scanLimit, scanned, len(items), serverTotal)
		default:
			log.Printf("chatapi: 会话列表 folder %d 为【不完整列表】：服务端未上报总数、也未返回完整列表，本次返回 %d 条（已扫描 %d 条）——无法确认列表是否完整，不作完整性保证", folderID, len(items), scanned)
		}
		if stopFolders {
			break
		}
	}
	storeNativePeerIndex(account.UserID, account.AccountID, index)
	return items, nil
}

// dialogFetchOutcome 描述一次会话列表拉取的完整性结论（R4.42）。
type dialogFetchOutcome int

const (
	// outcomeComplete：已确认完整（服务端直接给了完整列表，或已扫描条数达到上报总数）。
	outcomeComplete dialogFetchOutcome = iota
	// outcomeTruncated：服务端报了总数，但本次只扫描到一部分（受单次上限约束）。
	outcomeTruncated
	// outcomeUnknown：服务端既没报总数、也没给完整列表 —— 不作完整性保证。
	outcomeUnknown
	// outcomePartial：中途翻不动了（限流/传输失败），下次重来。
	outcomePartial
)

// classifyDialogFetch 判定本次会话列表是否完整（纯函数便于单测）。
//
// 关键：必须用「**已扫描条数** vs 服务端上报总数」，而不是「去重后返回条数
// vs 扫描上限」。后者在有重复项时必然失效——2.6.18 实测：扫描 500 条、按 peer
// 去重后 494 条、服务端上报 545 条，却因为 494 < 500 而落进「完整拉取完成」
// 分支，日志里出现「完整拉取完成：494 条（服务端共计 545 条）」这种自相矛盾
// 的一行，用户据此以为列表是全的（其实少了 51 个会话）。
func classifyDialogFetch(scanned, serverTotal int, sawFullList, partial bool) dialogFetchOutcome {
	switch {
	case partial:
		return outcomePartial
	case sawFullList:
		return outcomeComplete
	case serverTotal > 0 && scanned >= serverTotal:
		return outcomeComplete
	case serverTotal > 0:
		return outcomeTruncated
	default:
		return outcomeUnknown
	}
}

// dialogFolderIDs 决定本次会话列表要拉取的归档文件夹。
// R4.0a：默认（不显示归档）只拉 folder 0，省掉一次必然被前端过滤的 folder 1 拉取；
// 需要归档时才同时拉 0 和 1。
func dialogFolderIDs(includeArchived bool) []int {
	if includeArchived {
		return []int{0, 1}
	}
	return []int{0}
}

func flattenNativeDialogs(result tg.MessagesDialogsClass) ([]tg.DialogClass, []tg.MessageClass, []tg.ChatClass, []tg.UserClass, bool) {
	switch typed := result.(type) {
	case *tg.MessagesDialogs:
		return typed.Dialogs, typed.Messages, typed.Chats, typed.Users, true
	case *tg.MessagesDialogsSlice:
		return typed.Dialogs, typed.Messages, typed.Chats, typed.Users, true
	default:
		return nil, nil, nil, nil, false
	}
}

// lastMessageByID 把本页返回的 messages 按消息 ID 建索引——分页游标的 ID 与日期
// 都由它提供（等价于官方 dialogs.Iterator 里的 messageMap，只是那里按 peer 索引）。
func lastMessageByID(messages []tg.MessageClass) map[int]*tg.Message {
	byID := make(map[int]*tg.Message, len(messages))
	for _, item := range messages {
		if message, ok := item.(*tg.Message); ok && message != nil {
			byID[message.ID] = message
		}
	}
	return byID
}

// nativeDialogCursor 是 messages.getDialogs 的翻页位置。
// R4.39：peer / ID / date 三者缺一不可 —— offset_date 在 TL 里是无条件字段。
type nativeDialogCursor struct {
	Peer tg.InputPeerClass
	ID   int
	Date int
	OK   bool
}

// nativeDialogTotal 取服务端上报的会话总数与「本次响应是否已是完整列表」。
// messages.dialogsSlice 带 Count（该文件夹会话总数）；messages.dialogs 表示整个列表
// 一次给全 —— 官方 dialogs.Iterator 同样用它判定 lastBatch（iter.go:106-119）。
func nativeDialogTotal(result tg.MessagesDialogsClass) (total int, complete bool, ok bool) {
	switch typed := result.(type) {
	case *tg.MessagesDialogs:
		return len(typed.Dialogs), true, true
	case *tg.MessagesDialogsSlice:
		return typed.Count, false, true
	default:
		return 0, false, false
	}
}

// nextDialogCursor 计算「下一页从哪开始」，算法与 gotd 官方 dialogs.Iterator.apply
// （telegram/query/dialogs/iter.go:133-164）保持一致：
//   - offset_peer：本页最后一个能解析出 InputPeer 的会话；
//   - offset_id / offset_date：该会话 top message 的 ID 与日期（该消息不在本页
//     messages 里时沿用上一个已知值，与官方实现相同）。
//
// R4.39 根因：此前只推进 offset_peer + offset_id，漏了 offset_date（TL 无条件字段，
// gotd 生成的 EncodeBare 里是裸 `b.PutInt(g.OffsetDate)`，没有 flag 守卫）——服务端
// 拿 (date=0, id, peer) 定位不到「上一页末尾」，于是每页都从列表开头重发，页与页
// 大面积重叠：实测 4 页取回 400 条，按 peer 去重后只剩 102 条。
func nextDialogCursor(dialogs []tg.DialogClass, index map[string]nativePeerInfo, lastMessages map[int]*tg.Message) nativeDialogCursor {
	var cursor nativeDialogCursor
	for _, entry := range dialogs {
		dialog, ok := entry.(*tg.Dialog)
		if !ok || dialog == nil {
			continue
		}
		info, found := index[peerIDFromPeerClass(dialog.Peer)]
		if !found {
			continue
		}
		peer, err := nativeInputPeerFromInfo(info)
		if err != nil {
			continue
		}
		if message := lastMessages[dialog.TopMessage]; message != nil {
			cursor.ID = message.ID
			cursor.Date = message.Date
		}
		cursor.Peer = peer
		cursor.OK = true
	}
	return cursor
}

// sleepCtx 是「可被取消的等待」，用于翻页途中按 FLOOD_WAIT 秒数等待。
func sleepCtx(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func indexNativePeers(users []tg.UserClass, chats []tg.ChatClass) map[string]nativePeerInfo {
	index := map[string]nativePeerInfo{}
	for _, item := range users {
		user, ok := item.(*tg.User)
		if !ok || user == nil {
			continue
		}
		title := strings.TrimSpace(strings.TrimSpace(user.FirstName) + " " + strings.TrimSpace(user.LastName))
		photoID, hasPhoto := userProfilePhotoID(user.Photo)
		index["User:"+strconv.FormatInt(user.ID, 10)] = nativePeerInfo{
			PeerID:     "User:" + strconv.FormatInt(user.ID, 10),
			Type:       "user",
			ID:         strconv.FormatInt(user.ID, 10),
			AccessHash: strconv.FormatInt(user.AccessHash, 10),
			Title:      title,
			Username:   user.Username,
			Kind:       "private",
			PhotoID:    photoID,
			HasPhoto:   hasPhoto,
			Bot:        user.Bot,
			Contact:    user.Contact,
		}
	}
	for _, item := range chats {
		switch entity := item.(type) {
		case *tg.Channel:
			if entity == nil {
				continue
			}
			kind := "group"
			if entity.Broadcast {
				kind = "channel"
			}
			photoID, hasPhoto := chatPhotoID(entity.Photo)
			index["Channel:"+strconv.FormatInt(entity.ID, 10)] = nativePeerInfo{
				PeerID:     "Channel:" + strconv.FormatInt(entity.ID, 10),
				Type:       "channel",
				ID:         strconv.FormatInt(entity.ID, 10),
				AccessHash: strconv.FormatInt(entity.AccessHash, 10),
				Title:      entity.Title,
				Username:   entity.Username,
				Kind:       kind,
				PhotoID:    photoID,
				HasPhoto:   hasPhoto,
			}
		case *tg.Chat:
			if entity == nil {
				continue
			}
			photoID, hasPhoto := chatPhotoID(entity.Photo)
			index["Chat:"+strconv.FormatInt(entity.ID, 10)] = nativePeerInfo{
				PeerID:   "Chat:" + strconv.FormatInt(entity.ID, 10),
				Type:     "chat",
				ID:       strconv.FormatInt(entity.ID, 10),
				Title:    entity.Title,
				Kind:     "group",
				PhotoID:  photoID,
				HasPhoto: hasPhoto,
			}
		}
	}
	return index
}

func userProfilePhotoID(photo tg.UserProfilePhotoClass) (int64, bool) {
	typed, ok := photo.(*tg.UserProfilePhoto)
	if !ok || typed == nil {
		return 0, false
	}
	return typed.PhotoID, true
}

func chatPhotoID(photo tg.ChatPhotoClass) (int64, bool) {
	switch typed := photo.(type) {
	case *tg.ChatPhoto:
		if typed == nil {
			return 0, false
		}
		return typed.PhotoID, true
	case *tg.ChatPhotoEmpty:
		return 0, false
	default:
		return 0, false
	}
}

func chatTitle(info nativePeerInfo, fallback string) string {
	if strings.TrimSpace(info.Title) != "" {
		return info.Title
	}
	if strings.TrimSpace(info.Username) != "" {
		return info.Username
	}
	return coalesce(fallback, "Unknown")
}

func folderIDs(folder int) []int {
	if folder == 0 {
		return []int{}
	}
	return []int{folder}
}

func chatMatchesQuery(item map[string]any, query string) bool {
	title := strings.ToLower(chatString(item["title"]))
	username := strings.ToLower(chatString(item["username"]))
	return strings.Contains(title, query) || strings.Contains(username, query)
}

func nativeDialogMuted(dialog *tg.Dialog) bool {
	if dialog == nil {
		return false
	}
	return dialog.NotifySettings.MuteUntil > int(time.Now().Unix())
}

// --- 文件夹 ---------------------------------------------------------------

func (a *App) fetchNativeFolders(ctx context.Context, api *tg.Client, account NativeAccount) ([]map[string]any, error) {
	// R4.55①：走缓存层——folders 请求通常紧跟 /api/chats 到达（前端 250ms 后触发），
	// 直接复用刚拉好的全量列表，不再重复翻 6 页。
	chats, err := a.cachedNativeDialogs(ctx, api, account, maxChatDialogLimit, "", true)
	if err != nil {
		return nil, err
	}
	filtersResult, err := api.MessagesGetDialogFilters(ctx)
	if err != nil {
		// 文件夹不可用时退化为「按 folderId 合成」，与 Node 的兜底行为一致。
		log.Printf("chatapi: dialog filters unavailable for %s/%s: %v", account.UserID, account.AccountID, err)
		return syntheticNativeFolders(chats), nil
	}
	index := loadNativePeerIndex(account.UserID, account.AccountID)
	folders := []map[string]any{}
	for _, entry := range filtersResult.Filters {
		filter, ok := entry.(*tg.DialogFilter)
		if !ok || filter == nil || filter.ID == 0 || strings.TrimSpace(filter.Title) == "" {
			continue
		}
		item := map[string]any{
			"id":             filter.ID,
			"title":          filter.Title,
			"emoticon":       filter.Emoticon,
			"includePeerIds": nativePeerIDs(filter.IncludePeers, index),
			"pinnedPeerIds":  nativePeerIDs(filter.PinnedPeers, index),
			"excludePeerIds": nativePeerIDs(filter.ExcludePeers, index),
			"flags": map[string]bool{
				"contacts":        filter.Contacts,
				"nonContacts":     filter.NonContacts,
				"groups":          filter.Groups,
				"broadcasts":      filter.Broadcasts,
				"bots":            filter.Bots,
				"excludeMuted":    filter.ExcludeMuted,
				"excludeRead":     filter.ExcludeRead,
				"excludeArchived": filter.ExcludeArchived,
			},
		}
		chatIDs := []string{}
		for _, chat := range chats {
			if nativeFilterMatchesChat(item, chat) {
				chatIDs = append(chatIDs, chatString(chat["id"]))
			}
		}
		item["chatIds"] = chatIDs
		if len(chatIDs) > 0 || len(item["includePeerIds"].([]string)) > 0 || len(item["pinnedPeerIds"].([]string)) > 0 {
			folders = append(folders, item)
		}
	}
	if len(folders) > 0 {
		return folders, nil
	}
	return syntheticNativeFolders(chats), nil
}

func syntheticNativeFolders(chats []map[string]any) []map[string]any {
	byFolder := map[int][]string{}
	order := []int{}
	for _, chat := range chats {
		folder := chatInt(chat["folderId"])
		if folder == 0 {
			continue
		}
		if _, ok := byFolder[folder]; !ok {
			order = append(order, folder)
		}
		byFolder[folder] = append(byFolder[folder], chatString(chat["id"]))
	}
	folders := []map[string]any{}
	for _, id := range order {
		title := fmt.Sprintf("文件夹 %d", id)
		if id == 1 {
			title = "归档"
		}
		folders = append(folders, map[string]any{
			"id":             id,
			"title":          title,
			"emoticon":       "",
			"includePeerIds": []string{},
			"pinnedPeerIds":  []string{},
			"excludePeerIds": []string{},
			"flags":          map[string]bool{},
			"chatIds":        byFolder[id],
		})
	}
	return folders
}

func nativePeerIDs(peers []tg.InputPeerClass, index map[string]nativePeerInfo) []string {
	ids := []string{}
	for _, peer := range peers {
		id := inputPeerIDString(peer)
		if id == "" {
			continue
		}
		if info, ok := index[id]; ok && info.PeerID != "" {
			ids = append(ids, info.PeerID)
			continue
		}
		ids = append(ids, id)
	}
	return ids
}

func nativeFilterMatchesChat(filter map[string]any, chat map[string]any) bool {
	include := map[string]bool{}
	for _, id := range filter["includePeerIds"].([]string) {
		include[id] = true
	}
	for _, id := range filter["pinnedPeerIds"].([]string) {
		include[id] = true
	}
	exclude := map[string]bool{}
	for _, id := range filter["excludePeerIds"].([]string) {
		exclude[id] = true
	}
	chatID := chatString(chat["id"])
	if exclude[chatID] {
		return false
	}
	if include[chatID] {
		return true
	}
	for _, id := range chat["folderIds"].([]int) {
		if id == chatInt(filter["id"]) {
			return true
		}
	}
	flags, _ := filter["flags"].(map[string]bool)
	if flags["excludeArchived"] && chatBool(chat["archived"]) {
		return false
	}
	if flags["excludeMuted"] && chatBool(chat["muted"]) {
		return false
	}
	if flags["excludeRead"] && chatInt(chat["unreadCount"]) == 0 {
		return false
	}
	kind := chatString(chat["type"])
	if kind == "group" && flags["groups"] {
		return true
	}
	if kind == "channel" && flags["broadcasts"] {
		return true
	}
	if kind == "private" && flags["bots"] && chatBool(chat["bot"]) {
		return true
	}
	if kind == "private" && flags["contacts"] && chatBool(chat["contact"]) {
		return true
	}
	if kind == "private" && flags["nonContacts"] && !chatBool(chat["contact"]) && !chatBool(chat["bot"]) {
		return true
	}
	return false
}

// --- 消息历史 -------------------------------------------------------------

// nativeHistoryPage 是一页 messages.getHistory 的归一化结果。
// RawEntries 是服务端本页返回的**原始条目数**（含服务消息/空消息），
// 它与 Messages 的差值会让「返回条数 < 请求条数」天然成立，因此
// **不能**用「收到的消息条数」判历史尽头（R4.71 的误判正是这一类）。
type nativeHistoryPage struct {
	Messages   []*tg.Message
	RawEntries int
}

// nativeHistoryStats 是分页过程的可观测结果（供日志与单测断言）。
type nativeHistoryStats struct {
	Pages      int
	RawEntries int
	Messages   int
	ReachedEnd bool
	LastCursor int
}

// collectHistoryMessages 按 OffsetID 游标连续翻页并逐条序列化，直到：
//
//	① 已序列化条数达到 limit（调用方请求量已被如实兑现）；
//	② 服务端返回**空页** —— 这是唯一可靠的「已到历史尽头」信号
//	   （游标严格递减，空页即该位置之前再无消息）；
//	③ 页数预算 maxPages 用尽 —— 此时 ReachedEnd 保持 false，表示「还有更早历史」；
//	④ 游标无法推进（本页无可用消息 ID，或服务端未按游标前进）——防原地打转。
//
// **刻意不采用「本页不满一页即判尽头」**：一页里可能含服务消息，序列化后天然少于
// 请求量；且第三方库/TDLib 文档均提示「返回条数可以小于指定 limit」。用条数猜尽头
// 会把「一次抖动」固化成「永久截断」。代价仅是在真尽头多花 1 次 RPC 取空页确认。
//
// 任一分页 RPC 失败即整体返回 error，**绝不静默返回部分结果**：
// R4.39 教训——部分结果会被上层「不满一页」判据误读成「已到历史尽头」。
//
// 抽成纯函数（fetch/serialize 均为注入回调）是为了让分页游标推进、末尾判定、
// 跨页去重这三件最易出错的事可离线单测（铁律 4 的真实验证）。
func collectHistoryMessages(
	limit int,
	before int,
	maxPages int,
	fetch func(offsetID int, pageSize int) (nativeHistoryPage, error),
	serialize func(message *tg.Message) map[string]any,
	logf func(format string, args ...any),
) ([]map[string]any, nativeHistoryStats, error) {
	items := []map[string]any{}
	stats := nativeHistoryStats{}
	seen := map[int]bool{}
	cursor := before
	for page := 0; page < maxPages; page++ {
		// 页大小必须锁在服务端硬上限之内：超过 100 服务端会静默截断，
		// 于是「返回 < 请求」被误读为「已到末尾」（R4.71 根因）。
		pageSize := chatHistoryServerLimit
		if remain := limit - len(items); remain > 0 && remain < pageSize {
			pageSize = remain
		}
		chunk, err := fetch(cursor, pageSize)
		if err != nil {
			return nil, stats, err
		}
		stats.Pages++
		stats.RawEntries += chunk.RawEntries
		if chunk.RawEntries == 0 {
			stats.ReachedEnd = true
			break
		}
		added := 0
		pageCursor := 0
		for _, message := range chunk.Messages {
			if message == nil || message.ID <= 0 {
				continue
			}
			// pageCursor 取本页**全部**返回消息的最小 ID（含已去重的），
			// 这样即便服务端重发旧页也能让游标继续前进，不会卡死。
			if pageCursor == 0 || message.ID < pageCursor {
				pageCursor = message.ID
			}
			if seen[message.ID] {
				continue
			}
			seen[message.ID] = true
			items = append(items, serialize(message))
			added++
		}
		stats.Messages = len(items)
		if logf != nil {
			logf("history page %d：请求 %d 条 / 服务端返回 %d 条原始条目 / 新增 %d 条消息（累计 %d，下一页游标 %d）",
				stats.Pages, pageSize, chunk.RawEntries, added, stats.Messages, pageCursor)
		}
		if len(items) >= limit {
			break
		}
		if pageCursor <= 0 {
			// 本页没有任何可用消息 ID（整页服务消息等）——无法推进游标。
			// 不算「已到尽头」，交由上层按需继续（例如换个起点再扫）。
			break
		}
		if cursor > 0 && pageCursor >= cursor {
			// 服务端未按游标前进（返回了 ≥ 游标的消息）：再翻只会原地打转。
			break
		}
		cursor = pageCursor
		stats.LastCursor = pageCursor
		if nativeMessagePageGap > 0 {
			time.Sleep(nativeMessagePageGap)
		}
	}
	sortMessagesByID(items)
	return items, stats, nil
}

func (a *App) fetchNativeMessages(ctx context.Context, api *tg.Client, account NativeAccount, peerID string, limit int, before int, around int) ([]map[string]any, error) {
	info, err := a.resolveNativePeer(ctx, api, account, peerID)
	if err != nil {
		return nil, err
	}
	peer, err := nativeInputPeerFromInfo(info)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = defaultChatMessageLimit
	}
	if limit > maxChatMessageLimit {
		limit = maxChatMessageLimit
	}
	index := loadNativePeerIndex(account.UserID, account.AccountID)
	mergePagePeers := func(users []tg.UserClass, chats []tg.ChatClass) {
		for id, peerInfo := range indexNativePeers(users, chats) {
			index[id] = peerInfo
		}
	}

	// fetchPage 是「一页」的真实实现。瞬态失败重试一次（R4.37 教训：真分页后中间
	// 某页失败不应让整单报废），仍失败则上抛由上层决定重试/提示——绝不返回部分
	// 结果（见 collectHistoryMessages 注释）。
	fetchPage := func(offsetID int, pageSize int) (nativeHistoryPage, error) {
		request := &tg.MessagesGetHistoryRequest{Peer: peer, Limit: pageSize}
		if offsetID > 0 {
			request.OffsetID = offsetID
		}
		var lastErr error
		for attempt := 0; attempt < 2; attempt++ {
			result, callErr := api.MessagesGetHistory(ctx, request)
			if callErr == nil {
				entries, users, chats, ok := flattenNativeMessages(result)
				if !ok {
					return nativeHistoryPage{}, errors.New("Telegram 返回了不支持的消息结果")
				}
				mergePagePeers(users, chats)
				page := nativeHistoryPage{RawEntries: len(entries)}
				for _, entry := range entries {
					if message, ok := entry.(*tg.Message); ok && message != nil {
						page.Messages = append(page.Messages, message)
					}
				}
				return page, nil
			}
			lastErr = callErr
			if ctx.Err() != nil {
				break
			}
			time.Sleep(300 * time.Millisecond)
		}
		return nativeHistoryPage{}, fmt.Errorf("获取消息失败：%w", lastErr)
	}

	items := []map[string]any{}
	if around > 0 {
		// around（跳转到指定消息）语义是「以某条消息为中心的上下文窗口」，
		// 必须单次请求完成——翻页会把窗口拉偏。页大小同样受硬上限约束。
		request := &tg.MessagesGetHistoryRequest{
			Peer:      peer,
			Limit:     minInt(limit, chatHistoryServerLimit),
			OffsetID:  around,
			AddOffset: -limit / 2,
		}
		result, callErr := api.MessagesGetHistory(ctx, request)
		if callErr != nil {
			return nil, fmt.Errorf("获取消息失败：%w", callErr)
		}
		messages, users, chats, ok := flattenNativeMessages(result)
		if !ok {
			return nil, errors.New("Telegram 返回了不支持的消息结果")
		}
		mergePagePeers(users, chats)
		found := false
		for _, entry := range messages {
			message, ok := entry.(*tg.Message)
			if !ok || message == nil {
				continue
			}
			if message.ID == around {
				found = true
			}
			items = append(items, serializeNativeMessage(message, index))
		}
		if !found {
			target, targetErr := a.fetchNativeMessageByID(ctx, api, info, around)
			if targetErr == nil && target != nil {
				items = append(items, serializeNativeMessage(target, index))
			}
		}
	} else {
		// R4.71 根因修复：此前 Limit 直接透传 limit（可达 200），服务端按硬上限
		// 只回 100 条，调用方据此判「已到历史尽头」而停止翻页。现在内部按
		// OffsetID 游标真分页把「调用方请求量」如实兑现，页大小锁在硬上限内。
		var stats nativeHistoryStats
		items, stats, err = collectHistoryMessages(
			limit, before, nativeMessagePageRounds, fetchPage,
			func(message *tg.Message) map[string]any { return serializeNativeMessage(message, index) },
			log.Printf,
		)
		if err != nil {
			return nil, err
		}
		if stats.Pages > 1 || stats.RawEntries > stats.Messages {
			log.Printf("chatapi: /messages 深翻 %d 页、%d 条原始条目 → %d 条消息（空页确认到尽头=%v，末页游标=%d）",
				stats.Pages, stats.RawEntries, stats.Messages, stats.ReachedEnd, stats.LastCursor)
		}
	}
	storeNativePeerIndex(account.UserID, account.AccountID, index)
	sortMessagesByID(items)
	return items, nil
}

// fetchNativeMedia 返回会话内的媒体资源列表，字段与 Node serializeMediaResource 对齐，
// 并额外附带 nativeFile 元数据（fileId/accessHash/fileReference/dcId），
// 供 Node 直接构造 Go 原生下载任务（M3.2 的前置依赖）。
func (a *App) fetchNativeMedia(ctx context.Context, api *tg.Client, account NativeAccount, peerID string, limit int, before int) ([]map[string]any, error) {
	requestLimit := limit * 4
	if requestLimit > maxChatMessageLimit {
		requestLimit = maxChatMessageLimit
	}
	messages, err := a.fetchNativeMessages(ctx, api, account, peerID, requestLimit, before, 0)
	if err != nil {
		return nil, err
	}
	files := []map[string]any{}
	for _, item := range messages {
		media, _ := item["media"].(map[string]any)
		if len(media) == 0 || !chatBool(media["hasPreview"]) {
			continue
		}
		files = append(files, map[string]any{
			"id":            item["id"],
			"date":          item["date"],
			"text":          item["text"],
			"fileName":      mediaFileName(media),
			"kind":          chatString(media["kind"]),
			"size":          chatString(media["size"]),
			"width":         chatInt(media["width"]),
			"height":        chatInt(media["height"]),
			"duration":      chatInt(media["duration"]),
			"mimeType":      chatString(media["mimeType"]),
			"fileId":        chatString(media["fileId"]),
			"accessHash":    chatString(media["accessHash"]),
			"fileReference": chatString(media["fileReference"]),
			"dcId":          chatInt(media["dcId"]),
		})
		if len(files) >= limit {
			break
		}
	}
	// 与 Node chatMedia 保持一致：最新的媒体在前，便于前端分页取 min(id) 作为 nextBefore。
	for i, j := 0, len(files)-1; i < j; i, j = i+1, j-1 {
		files[i], files[j] = files[j], files[i]
	}
	return files, nil
}

func mediaFileName(media map[string]any) string {
	if name := chatString(media["fileName"]); name != "" {
		return name
	}
	if mime := chatString(media["mimeType"]); mime != "" {
		return mime
	}
	return "Telegram 媒体"
}

func (a *App) fetchNativeMessageByID(ctx context.Context, api *tg.Client, info nativePeerInfo, messageID int) (*tg.Message, error) {
	ids := []tg.InputMessageClass{&tg.InputMessageID{ID: messageID}}
	var result tg.MessagesMessagesClass
	var err error
	if info.Type == "channel" {
		accessHash, parseErr := strconv.ParseInt(info.AccessHash, 10, 64)
		if parseErr != nil {
			return nil, fmt.Errorf("invalid channel access hash: %w", parseErr)
		}
		result, err = api.ChannelsGetMessages(ctx, &tg.ChannelsGetMessagesRequest{
			Channel: &tg.InputChannel{ChannelID: int64FromString(info.ID), AccessHash: accessHash},
			ID:      ids,
		})
	} else {
		result, err = api.MessagesGetMessages(ctx, ids)
	}
	if err != nil {
		return nil, err
	}
	messages, _, _, ok := flattenNativeMessages(result)
	if !ok {
		return nil, errors.New("unexpected messages result")
	}
	for _, entry := range messages {
		if message, ok := entry.(*tg.Message); ok && message != nil && message.ID == messageID {
			return message, nil
		}
	}
	return nil, errors.New("message not found")
}

func flattenNativeMessages(result tg.MessagesMessagesClass) ([]tg.MessageClass, []tg.UserClass, []tg.ChatClass, bool) {
	switch typed := result.(type) {
	case *tg.MessagesMessages:
		return typed.Messages, typed.Users, typed.Chats, true
	case *tg.MessagesMessagesSlice:
		return typed.Messages, typed.Users, typed.Chats, true
	case *tg.MessagesChannelMessages:
		return typed.Messages, typed.Users, typed.Chats, true
	default:
		return nil, nil, nil, false
	}
}

func sortMessagesByID(items []map[string]any) {
	for i := 1; i < len(items); i++ {
		for j := i; j > 0 && chatInt(items[j]["id"]) < chatInt(items[j-1]["id"]); j-- {
			items[j], items[j-1] = items[j-1], items[j]
		}
	}
}

func formatGroupedID(value int64) string {
	if value == 0 {
		return ""
	}
	return strconv.FormatInt(value, 10)
}

func serializeNativeMessage(message *tg.Message, index map[string]nativePeerInfo) map[string]any {
	senderID := peerIDFromPeerClass(message.FromID)
	if senderID == "" {
		senderID = peerIDFromPeerClass(message.PeerID)
	}
	sender := serializeNativeSender(index[senderID], senderID)
	return map[string]any{
		"id":        message.ID,
		"date":      time.Unix(int64(message.Date), 0).UTC().Format(time.RFC3339),
		"text":      message.Message,
		"entities":  serializeNativeEntities(message),
		"outgoing":  message.Out,
		"senderId":  senderID,
		"sender":    sender,
		"groupedId": formatGroupedID(message.GroupedID),
		"buttons":   serializeNativeButtons(message.ReplyMarkup),
		"media":     serializeNativeMedia(message),
	}
}

func serializeNativeSender(info nativePeerInfo, fallback string) map[string]any {
	id := info.PeerID
	if id == "" {
		id = fallback
	}
	title := chatTitle(info, fallback)
	return map[string]any{
		"id":       id,
		"title":    title,
		"username": info.Username,
		"rawId":    coalesce(info.ID, fallback),
	}
}

func serializeNativeEntities(message *tg.Message) []map[string]any {
	out := []map[string]any{}
	for _, entry := range message.Entities {
		if entry == nil {
			continue
		}
		entity, ok := entityOffsets(entry)
		if !ok {
			continue
		}
		value := message.Message
		if entity.offset < len(value) && entity.length > 0 {
			end := entity.offset + entity.length
			if end > len(value) {
				end = len(value)
			}
			value = value[entity.offset:end]
		} else {
			value = ""
		}
		url := entityNativeURL(entity, value)
		if url == "" {
			continue
		}
		if strings.HasPrefix(url, "t.me/") {
			url = "https://" + url
		}
		out = append(out, map[string]any{
			"offset": entity.offset,
			"length": entity.length,
			"url":    url,
			"type":   entity.typeName,
		})
	}
	return out
}

type nativeEntity struct {
	typeName string
	offset   int
	length   int
	url      string
	userID   int64
}

func entityOffsets(entry tg.MessageEntityClass) (nativeEntity, bool) {
	typeName := strings.TrimPrefix(fmt.Sprintf("%T", entry), "*tg.")
	entity := nativeEntity{typeName: typeName}
	switch typed := entry.(type) {
	case *tg.MessageEntityURL:
		entity.offset, entity.length = typed.Offset, typed.Length
	case *tg.MessageEntityTextURL:
		entity.offset, entity.length, entity.url = typed.Offset, typed.Length, typed.URL
	case *tg.MessageEntityMention:
		entity.offset, entity.length = typed.Offset, typed.Length
	case *tg.MessageEntityMentionName:
		entity.offset, entity.length, entity.userID = typed.Offset, typed.Length, typed.UserID
	case *tg.MessageEntityEmail:
		entity.offset, entity.length = typed.Offset, typed.Length
	case *tg.MessageEntityHashtag:
		entity.offset, entity.length = typed.Offset, typed.Length
	case *tg.MessageEntityBotCommand:
		entity.offset, entity.length = typed.Offset, typed.Length
	case *tg.MessageEntityCashtag:
		entity.offset, entity.length = typed.Offset, typed.Length
	default:
		if provider, ok := entry.(interface {
			GetOffset() int
			GetLength() int
		}); ok {
			entity.offset, entity.length = provider.GetOffset(), provider.GetLength()
		} else {
			return entity, false
		}
	}
	return entity, true
}

func entityNativeURL(entity nativeEntity, value string) string {
	if entity.url != "" {
		return entity.url
	}
	// gotd 生成的类型名是全大写的 MessageEntityURL，GramJS 侧是 MessageEntityUrl，
	// 统一转成小写比较，避免大小写差异导致链接实体被静默丢弃。
	switch strings.ToLower(entity.typeName) {
	case "messageentityurl":
		return value
	case "messageentitymention":
		if strings.HasPrefix(value, "@") {
			return "https://t.me/" + value[1:]
		}
	case "messageentitymentionname":
		if entity.userID != 0 {
			return fmt.Sprintf("tg://user?id=%d", entity.userID)
		}
	}
	return ""
}

func serializeNativeButtons(markup tg.ReplyMarkupClass) [][]map[string]any {
	rows := [][]map[string]any{}
	inline, ok := markup.(*tg.ReplyInlineMarkup)
	if !ok || inline == nil {
		return rows
	}
	for _, row := range inline.Rows {
		buttons := []map[string]any{}
		for _, entry := range row.Buttons {
			button := map[string]any{"text": "", "url": "", "data": "", "type": "unsupported"}
			switch typed := entry.(type) {
			case *tg.KeyboardButtonURL:
				button["text"], button["url"], button["type"] = typed.Text, typed.URL, "url"
			case *tg.KeyboardButtonCallback:
				button["text"], button["type"] = typed.Text, "callback"
				button["data"] = base64.StdEncoding.EncodeToString(typed.Data)
			case *tg.KeyboardButton:
				button["text"] = typed.Text
			default:
				continue
			}
			buttons = append(buttons, button)
		}
		if len(buttons) > 0 {
			rows = append(rows, buttons)
		}
	}
	return rows
}

func serializeNativeMedia(message *tg.Message) map[string]any {
	media, ok := message.GetMedia()
	if !ok || media == nil {
		return nil
	}
	className := strings.TrimPrefix(fmt.Sprintf("%T", media), "*tg.")
	switch typed := media.(type) {
	case *tg.MessageMediaPhoto:
		item := map[string]any{
			"className":     className,
			"hasPreview":    true,
			"mimeType":      "image/jpeg",
			"kind":          "image",
			"width":         0,
			"height":        0,
			"duration":      0,
			"fileName":      "",
			"size":          "0",
			"dcId":          0,
			"fileId":        "",
			"accessHash":    "",
			"fileReference": "",
		}
		if photo, ok := typed.GetPhoto(); ok {
			if value, ok := photo.(*tg.Photo); ok && value != nil {
				// 2.6.69：补全照片下载元数据——此前 fileId/accessHash/fileReference
				// 恒为空、size 恒为 0，照片缓存任务在 Go 侧一律「缺少 file location
				// 元数据」失败。photoSize 取最大光栅尺寸的类型（InputPhotoFileLocation
				// 必须给出真实存在的尺寸类型），progressive 照片取其 sizes 数组最大值。
				var (
					maxSize  int64
					bestType string
				)
				for _, size := range value.Sizes {
					switch concrete := size.(type) {
					case *tg.PhotoSize:
						item["width"], item["height"] = concrete.W, concrete.H
						if int64(concrete.Size) >= maxSize {
							maxSize, bestType = int64(concrete.Size), concrete.Type
						}
					case *tg.PhotoSizeProgressive:
						item["width"], item["height"] = concrete.W, concrete.H
						for _, progressive := range concrete.Sizes {
							if int64(progressive) >= maxSize {
								maxSize, bestType = int64(progressive), concrete.Type
							}
						}
					}
				}
				item["fileName"] = fmt.Sprintf("photo-%d.jpg", value.ID)
				item["dcId"] = value.DCID
				item["size"] = strconv.FormatInt(maxSize, 10)
				item["fileId"] = strconv.FormatInt(value.ID, 10)
				item["accessHash"] = strconv.FormatInt(value.AccessHash, 10)
				item["fileReference"] = base64.StdEncoding.EncodeToString(value.FileReference)
				item["photoSize"] = bestType
			}
		}
		return item
	case *tg.MessageMediaDocument:
		doc, ok := typed.GetDocument()
		if !ok {
			return nil
		}
		value, ok := doc.(*tg.Document)
		if !ok || value == nil {
			return nil
		}
		kind := "file"
		switch {
		case strings.HasPrefix(value.MimeType, "image/"):
			kind = "image"
		case strings.HasPrefix(value.MimeType, "video/") || value.MimeType == "application/x-tgsticker":
			kind = "video"
		}
		item := map[string]any{
			"className":     className,
			"hasPreview":    true,
			"mimeType":      value.MimeType,
			"kind":          kind,
			"width":         0,
			"height":        0,
			"duration":      0,
			"fileName":      "",
			"size":          strconv.FormatInt(value.Size, 10),
			"dcId":          value.DCID,
			"fileId":        strconv.FormatInt(value.ID, 10),
			"accessHash":    strconv.FormatInt(value.AccessHash, 10),
			"fileReference": base64.StdEncoding.EncodeToString(value.FileReference),
		}
		for _, attribute := range value.Attributes {
			switch typedAttr := attribute.(type) {
			case *tg.DocumentAttributeFilename:
				item["fileName"] = typedAttr.FileName
			case *tg.DocumentAttributeVideo:
				item["duration"] = typedAttr.Duration
				item["width"] = typedAttr.W
				item["height"] = typedAttr.H
				if kind == "file" {
					kind = "video"
					item["kind"] = "video"
				}
			case *tg.DocumentAttributeImageSize:
				item["width"] = typedAttr.W
				item["height"] = typedAttr.H
			}
		}
		return item
	}
	return map[string]any{
		"className":     className,
		"hasPreview":    false,
		"mimeType":      "",
		"kind":          "file",
		"width":         0,
		"height":        0,
		"duration":      0,
		"fileName":      "",
		"size":          "0",
		"dcId":          0,
		"fileId":        "",
		"accessHash":    "",
		"fileReference": "",
	}
}

// --- peer 解析 ------------------------------------------------------------

// peerIndexUsable 判断索引条目是否「可直接使用」。channel 必须带 accessHash——
// 否则 main.go 的 file_reference 刷新链路必然以「native peer 元数据缺失」失败，
// 等于没有命中；这类贫信息（由消息发送者缓存产生）若在索引里短路返回，会让
// 「回拉会话列表自愈」永远不被触发，解析逻辑在空 accessHash 上原地绕圈
// （R4.36 核证）。
func peerIndexUsable(info nativePeerInfo) bool {
	if strings.TrimSpace(info.Type) == "" {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(info.Type), "channel") {
		return strings.TrimSpace(info.AccessHash) != ""
	}
	return true
}

// lookupNativePeer 在索引中查找可用条目；未命中或条目不可用时返回 false，
// 让调用方继续走「回拉会话列表 + 深翻分页」自愈路径。
func lookupNativePeer(index map[string]nativePeerInfo, peerID string) (nativePeerInfo, bool) {
	if len(index) == 0 {
		return nativePeerInfo{}, false
	}
	info, ok := index[peerID]
	if !ok || !peerIndexUsable(info) {
		return nativePeerInfo{}, false
	}
	return info, true
}

// resolveNativePeer 把 "User:123" / "Chat:123" / "Channel:123" 解析为带 accessHash 的元数据。
// accessHash 只能从 dialogs 返回的 entity 中获得，故本地索引未命中时回拉一次会话列表。
// nativePeerBackfillRounds 深翻分页轮数上限：每轮 dialogPageSize(100) 会话，
// 30 轮 ≈ 3000/文件夹。R4.36 修正——此前按「每轮 500 会话」设计，而 MTProto
// 单页硬上限只有 100，每轮都会被误判为「不满页 = 已到末尾」，分页从未真正推进，
// 这正是「第 100 条之后的频道永远解析不到」的根因。
const nativePeerBackfillRounds = nativeDialogPageRounds

// backfillNativePeerIndex 深翻会话列表分页，为 peer 索引补齐「不在首批 500 个
// 会话」的频道/用户。R4.30：resolveNativePeer 此前只拉一次会话列表（上限 500），
// 会话数超过上限的账号（实测存在）解析不到目标频道，file_reference 刷新以
// 「找不到会话」终态失败。这里按 Telegram 标准分页（offset_peer + offset_id）
// 逐轮后翻，每轮把拿到的 peers 并入索引并落盘——即使中途失败，已翻到的部分
// 也保留。folder 0（主列表）与 folder 1（归档）各自翻满轮数。
func (a *App) backfillNativePeerIndex(ctx context.Context, api *tg.Client, account NativeAccount) error {
	for _, folderID := range []int{0, 1} {
		var offsetPeer tg.InputPeerClass = &tg.InputPeerEmpty{}
		offsetID := 0
		offsetDate := 0
		fetched := 0
		serverTotal := 0
		for round := 0; round < nativePeerBackfillRounds; round++ {
			request := &tg.MessagesGetDialogsRequest{
				OffsetPeer: offsetPeer,
				OffsetID:   offsetID,
				// R4.39：与 fetchNativeDialogs 同一处游标 bug —— offset_date 是 TL
				// 无条件字段，漏传会让服务端定位不到上一页末尾、每轮从列表开头重发，
				// 深翻看起来在跑却几乎翻不出去（peer 索引长期停在几百个也是这个原因）。
				OffsetDate: offsetDate,
				Limit:      dialogPageSize,
			}
			if folderID > 0 {
				request.SetFolderID(folderID)
			}
			result, err := api.MessagesGetDialogs(ctx, request)
			if err != nil {
				return fmt.Errorf("深翻会话列表（folder %d 第 %d 轮）失败：%w", folderID, round+1, err)
			}
			dialogs, messages, chats, users, ok := flattenNativeDialogs(result)
			if !ok {
				break
			}
			index := indexNativePeers(users, chats)
			storeNativePeerIndex(account.UserID, account.AccountID, index)
			pageTotal, complete, hasTotal := nativeDialogTotal(result)
			if hasTotal {
				serverTotal = pageTotal
			}
			fetched += len(dialogs)
			log.Printf("chatapi: 深翻 folder %d 第 %d 轮：返回 %d 条 / 累计 %d（服务端共计 %d）", folderID, round+1, len(dialogs), fetched, serverTotal)
			if len(dialogs) == 0 || complete {
				break // 空页或服务端已给全量：到底了
			}
			// 游标统一走 nextDialogCursor（与官方 dialogs.Iterator 同算法）。
			// 拿不到（类型异常/索引缺 accessHash）就到此为止，避免盲目空翻。
			next := nextDialogCursor(dialogs, index, lastMessageByID(messages))
			if !next.OK {
				break
			}
			offsetPeer, offsetID, offsetDate = next.Peer, next.ID, next.Date
			if serverTotal > 0 && fetched >= serverTotal {
				break
			}
			if sleepErr := sleepCtx(ctx, nativeDialogPageGap); sleepErr != nil {
				return sleepErr
			}
		}
	}
	return nil
}

func (a *App) resolveNativePeer(ctx context.Context, api *tg.Client, account NativeAccount, peerID string) (nativePeerInfo, error) {
	peerID = strings.TrimSpace(peerID)
	if peerID == "" {
		return nativePeerInfo{}, errors.New("缺少 peer 参数")
	}
	if info, ok := lookupNativePeer(loadNativePeerIndex(account.UserID, account.AccountID), peerID); ok {
		return info, nil
	}
	// R4.35：解析闸门——singleflight（并发任务只发一轮 dialogs 拉取/深翻）
	// + 失败冷却（被 Telegram 限流后账号级退避，不再 5~10s 就重翻）。
	// R4.36：冷却分级——结构性失败只退避该 peer，并把连续失败升级为可操作终态。
	return a.peerResolveGate(nativeAccountKey(account.UserID, account.AccountID), peerID, func() (nativePeerInfo, error) {
		return a.resolveNativePeerUncached(ctx, api, account, peerID)
	})
}

// resolveNativePeerUncached 单次真实解析：回拉首批会话 → 深翻分页 → 再查索引。
// 调用方须经 peerResolveGate（闸门保证同账号同一时刻只跑一轮）。
func (a *App) resolveNativePeerUncached(ctx context.Context, api *tg.Client, account NativeAccount, peerID string) (nativePeerInfo, error) {
	if _, err := a.fetchNativeDialogs(ctx, api, account, maxChatDialogLimit, "", true); err != nil {
		return nativePeerInfo{}, err
	}
	if info, ok := lookupNativePeer(loadNativePeerIndex(account.UserID, account.AccountID), peerID); ok {
		return info, nil
	}
	// R4.30：首批 500 会话没有目标 peer 时深翻分页（最多 6 轮/文件夹）。
	// 深翻失败不阻断——已翻到的部分可能已包含目标，最后再查一次索引；
	// R4.35：失败原因保留进最终错误，让 FLOOD_WAIT 秒数能被 floodWaitFromError
	// 提取（此前深翻的 FLOOD_WAIT 只写日志，任务按通用退避 5~10s 重试，
	// 在限流窗口内反复撞墙、把限流喂得更大）。
	var backfillErr error
	if err := a.backfillNativePeerIndex(ctx, api, account); err != nil {
		backfillErr = err
		log.Printf("chatapi: peer %s 深翻会话列表未完成：%v", peerID, err)
	}
	if info, ok := lookupNativePeer(loadNativePeerIndex(account.UserID, account.AccountID), peerID); ok {
		return info, nil
	}
	if backfillErr != nil {
		return nativePeerInfo{}, fmt.Errorf("找不到会话 %s，可能已退出该群组、会话已被删除，或 Telegram 暂时无法解析该会话；索引刷新未完成：%w", peerID, backfillErr)
	}
	return nativePeerInfo{}, fmt.Errorf("找不到会话 %s，可能已退出该群组、会话已被删除，或 Telegram 暂时无法解析该会话", peerID)
}

// peerResolveCall 一次在途解析的共享结果（singleflight）。
type peerResolveCall struct {
	done chan struct{}
	info nativePeerInfo
	err  error
}

// peer 解析冷却：失败后按失败性质分级退避，至少 60s；FLOOD_WAIT 时按 Telegram
// 给的秒数等待（封顶 15 分钟），避免在限流窗口内反复深翻。
const (
	peerResolveBaseCooldown = 60 * time.Second
	peerResolveMaxCooldown  = 15 * time.Minute
	// peerStructFailThreshold 连续多少次「结构性找不到会话」后判定为不可达
	//（频道已退出/被删除）。深翻分页 + 索引落盘都覆盖过了，再重试不会变好。
	peerStructFailThreshold = 3
)

// peerUnreachableError 表示该 peer 结构性不可达：连续多轮解析（含深翻分页）
// 都找不到它，说明它已不在账号会话列表里（已退出该群组/频道被删除）。
// 这不是瞬态错误——无限重试没有意义，必须转成带操作指引的终态。
// 手动重试会重置计数，用户重新加入频道后可以立刻恢复。
type peerUnreachableError struct {
	PeerID string
	Count  int
}

func (e *peerUnreachableError) Error() string {
	return fmt.Sprintf("频道 %s 已不在你的会话列表中（连续 %d 次解析失败，已含会话列表深翻分页）：可能你已退出该群组，或该频道已被删除。"+
		"该文件的下载无法继续——请先把该频道重新加入你的 Telegram 账号，然后点「重试」恢复（重试会重置解析计数）", e.PeerID, e.Count)
}

// isRateLimitPeerError 区分「限流/传输类失败」与「结构性失败」：
// 前者账号级退避（保护账号不再撞 FLOOD_WAIT），后者只退避该 peer
// （否则一个不可达频道会把其他健康频道的解析一起冻结 60s，R4.36 核证）。
func isRateLimitPeerError(err error) bool {
	if err == nil {
		return false
	}
	if floodWaitFromError(err) > 0 {
		return true
	}
	msg := strings.ToLower(err.Error())
	for _, marker := range []string{
		"flood_wait", "floodwait", "too many requests", "timeout", "deadline exceeded",
		"connection", "retry limit reached", "retryuntilack", "engine was closed", "eof",
	} {
		if strings.Contains(msg, marker) {
			return true
		}
	}
	return false
}

// peerResolveCooldownDuration 依据失败原因计算冷却时长。纯函数便于单测。
func peerResolveCooldownDuration(err error) time.Duration {
	d := peerResolveBaseCooldown
	if wait := floodWaitFromError(err); wait > 0 {
		if wd := time.Duration(wait) * time.Second; wd > d {
			d = wd
		}
	}
	if d > peerResolveMaxCooldown {
		d = peerResolveMaxCooldown
	}
	return d
}

// peerResolveGate peer 解析闸门（R4.35 引入，R4.36 分级）：
//   - 账号级冷却：仅限流/传输类失败后设置，保护账号不再撞 FLOOD_WAIT；
//   - peer 级冷却：结构性「找不到会话」只退避该 peer，不连坐其他频道的解析；
//   - singleflight：同账号并发解析共享一轮结果，不重复深翻；
//   - 连续 peerStructFailThreshold 次结构性失败 → peerUnreachableError（终态）。
//
// 实测背景（2.6.12）：三个任务同时解析同一个缺失 accessHash 的频道，
// 各自全量深翻会话列表 → FLOOD_WAIT(9)/(6) → 秒级重试再翻 → 限流自噬。
// 实测背景（2.6.13）：同一个不可达频道让整个账号的解析冻结 60s。
func (a *App) peerResolveGate(accountKey, peerID string, fn func() (nativePeerInfo, error)) (nativePeerInfo, error) {
	peerKey := peerResolveKeyOf(accountKey, peerID)
	a.peerResolveMu.Lock()
	// 惰性初始化：测试与部分构造点用 App 字面量，未走 newApp 初始化。
	if a.peerResolveInflight == nil {
		a.peerResolveInflight = map[string]*peerResolveCall{}
	}
	if a.peerResolveCooldown == nil {
		a.peerResolveCooldown = map[string]time.Time{}
	}
	if a.peerResolvePeerCooldown == nil {
		a.peerResolvePeerCooldown = map[string]time.Time{}
	}
	if a.peerResolveFailCount == nil {
		a.peerResolveFailCount = map[string]int{}
	}
	if until, ok := a.peerResolveCooldown[accountKey]; ok {
		if remain := time.Until(until); remain > 0 {
			a.peerResolveMu.Unlock()
			return nativePeerInfo{}, fmt.Errorf("会话索引解析在冷却中（剩余 %s）——上一轮解析被 Telegram 限流，冷却结束会自动重试", remain.Round(time.Second))
		}
		delete(a.peerResolveCooldown, accountKey)
	}
	if until, ok := a.peerResolvePeerCooldown[peerKey]; ok {
		if remain := time.Until(until); remain > 0 {
			a.peerResolveMu.Unlock()
			return nativePeerInfo{}, fmt.Errorf("该频道解析退避中（剩余 %s）——上一轮解析没找到这个会话，稍后会自动重试", remain.Round(time.Second))
		}
		delete(a.peerResolvePeerCooldown, peerKey)
	}
	if call := a.peerResolveInflight[accountKey]; call != nil {
		a.peerResolveMu.Unlock()
		<-call.done
		return call.info, call.err
	}
	call := &peerResolveCall{done: make(chan struct{})}
	a.peerResolveInflight[accountKey] = call
	a.peerResolveMu.Unlock()

	info, err := fn()

	a.peerResolveMu.Lock()
	delete(a.peerResolveInflight, accountKey)
	if err == nil {
		// 解析成功：结构性失败计数归零（频道重新可达后立刻恢复常态）。
		delete(a.peerResolveFailCount, peerKey)
	} else if isRateLimitPeerError(err) {
		cooldown := peerResolveCooldownDuration(err)
		a.peerResolveCooldown[accountKey] = time.Now().Add(cooldown)
		log.Printf("peer resolve gate: account %s 解析失败（限流/传输类），%s 内不再发起解析：%v", accountKey, cooldown, err)
	} else {
		cooldown := peerResolveCooldownDuration(err)
		a.peerResolvePeerCooldown[peerKey] = time.Now().Add(cooldown)
		a.peerResolveFailCount[peerKey]++
		count := a.peerResolveFailCount[peerKey]
		log.Printf("peer resolve gate: %s 解析失败（结构性，第 %d/%d 次），%s 内不再解析该 peer：%v", peerID, count, peerStructFailThreshold, cooldown, err)
		if count >= peerStructFailThreshold {
			// 深翻分页 + 索引落盘都覆盖过仍找不到 → 结构性不可达，转可操作终态。
			err = &peerUnreachableError{PeerID: peerID, Count: count}
		}
	}
	call.info, call.err = info, err
	close(call.done)
	a.peerResolveMu.Unlock()
	return info, err
}

// peerResolveKeyOf 组合「账号 + peer」的解析退避键。
func peerResolveKeyOf(accountKey, peerID string) string {
	return accountKey + "|" + peerID
}

// peerResolveCooldownRemaining 返回该任务 peer 的解析冷却剩余时间（账号级限流冷却
// 或 peer 级结构性退避，取先到期的那个）。供调度层在启动前判断——冷却期内启动
// 注定失败，只是白建连接与白选 DC（R4.36-C）。
func (a *App) peerResolveCooldownRemaining(userID, accountID, peerID string) (time.Duration, bool) {
	if userID == "" || accountID == "" || peerID == "" {
		return 0, false
	}
	accountKey := nativeAccountKey(userID, accountID)
	peerKey := peerResolveKeyOf(accountKey, peerID)
	a.peerResolveMu.Lock()
	defer a.peerResolveMu.Unlock()
	now := time.Now()
	if until, ok := a.peerResolveCooldown[accountKey]; ok {
		if remain := until.Sub(now); remain > 0 {
			return remain, true
		}
	}
	if until, ok := a.peerResolvePeerCooldown[peerKey]; ok {
		if remain := until.Sub(now); remain > 0 {
			return remain, true
		}
	}
	return 0, false
}

// resetPeerResolveFailures 手动重试时清除该 peer 的结构性失败计数与退避，
// 让「重新加入频道 → 点重试」能立即恢复解析（R4.36）。
func (a *App) resetPeerResolveFailures(userID, accountID, peerID string) {
	if userID == "" || accountID == "" || peerID == "" {
		return
	}
	accountKey := nativeAccountKey(userID, accountID)
	peerKey := peerResolveKeyOf(accountKey, peerID)
	a.peerResolveMu.Lock()
	defer a.peerResolveMu.Unlock()
	delete(a.peerResolveFailCount, peerKey)
	delete(a.peerResolvePeerCooldown, peerKey)
}

func nativeInputPeerFromInfo(info nativePeerInfo) (tg.InputPeerClass, error) {
	id := int64FromString(info.ID)
	if id == 0 {
		return nil, errors.New("invalid peer id")
	}
	switch info.Type {
	case "user":
		accessHash, err := strconv.ParseInt(info.AccessHash, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid user access hash: %w", err)
		}
		return &tg.InputPeerUser{UserID: id, AccessHash: accessHash}, nil
	case "chat":
		return &tg.InputPeerChat{ChatID: id}, nil
	case "channel":
		accessHash, err := strconv.ParseInt(info.AccessHash, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid channel access hash: %w", err)
		}
		return &tg.InputPeerChannel{ChannelID: id, AccessHash: accessHash}, nil
	}
	return nil, fmt.Errorf("unsupported peer type %q", info.Type)
}

func inputPeerIDString(peer tg.InputPeerClass) string {
	switch typed := peer.(type) {
	case *tg.InputPeerUser:
		if typed == nil {
			return ""
		}
		return "User:" + strconv.FormatInt(typed.UserID, 10)
	case *tg.InputPeerChat:
		if typed == nil {
			return ""
		}
		return "Chat:" + strconv.FormatInt(typed.ChatID, 10)
	case *tg.InputPeerChannel:
		if typed == nil {
			return ""
		}
		return "Channel:" + strconv.FormatInt(typed.ChannelID, 10)
	}
	return ""
}

func peerIDFromPeerClass(peer tg.PeerClass) string {
	switch typed := peer.(type) {
	case *tg.PeerUser:
		if typed == nil {
			return ""
		}
		return "User:" + strconv.FormatInt(typed.UserID, 10)
	case *tg.PeerChat:
		if typed == nil {
			return ""
		}
		return "Chat:" + strconv.FormatInt(typed.ChatID, 10)
	case *tg.PeerChannel:
		if typed == nil {
			return ""
		}
		return "Channel:" + strconv.FormatInt(typed.ChannelID, 10)
	}
	return ""
}

// --- 头像 -----------------------------------------------------------------

// fetchNativeAvatarOnAPI 在已就绪的连接上拉取头像字节（R4.54：由调用方提供
// 常驻池连接或独立连接，本函数不再自行 client.Run）。
func (a *App) fetchNativeAvatarOnAPI(ctx context.Context, api *tg.Client, client *telegram.Client, account NativeAccount, peerID string) ([]byte, error) {
	var (
		data []byte
		err  error
	)
	info := nativePeerInfo{PeerID: peerID}
	if peerID == "" || peerID == "__self" {
		self, selfErr := a.nativeSelfInfo(ctx, api)
		if selfErr != nil {
			return nil, selfErr
		}
		info = self
	} else {
		resolved, resolveErr := a.resolveNativePeer(ctx, api, account, peerID)
		if resolveErr != nil {
			return nil, resolveErr
		}
		info = resolved
	}
	if !info.HasPhoto || info.PhotoID == 0 {
		return nil, errors.New("暂无头像")
	}
	peer, peerErr := nativeInputPeerFromInfo(info)
	if peerErr != nil {
		return nil, peerErr
	}
	location := &tg.InputPeerPhotoFileLocation{Peer: peer, PhotoID: info.PhotoID}
	data, err = downloadNativeFile(ctx, client, location)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, errors.New("暂无头像")
	}
	return data, nil
}

func (a *App) nativeSelfInfo(ctx context.Context, api *tg.Client) (nativePeerInfo, error) {
	users, err := api.UsersGetUsers(ctx, []tg.InputUserClass{&tg.InputUserSelf{}})
	if err != nil {
		return nativePeerInfo{}, fmt.Errorf("获取账号信息失败：%w", err)
	}
	for _, entry := range users {
		user, ok := entry.(*tg.User)
		if !ok || user == nil {
			continue
		}
		photoID, hasPhoto := userProfilePhotoID(user.Photo)
		title := strings.TrimSpace(strings.TrimSpace(user.FirstName) + " " + strings.TrimSpace(user.LastName))
		return nativePeerInfo{
			PeerID:     "User:" + strconv.FormatInt(user.ID, 10),
			Type:       "user",
			ID:         strconv.FormatInt(user.ID, 10),
			AccessHash: strconv.FormatInt(user.AccessHash, 10),
			Title:      title,
			Username:   user.Username,
			Kind:       "private",
			PhotoID:    photoID,
			HasPhoto:   hasPhoto,
			Bot:        user.Bot,
			Contact:    user.Contact,
		}, nil
	}
	return nativePeerInfo{}, errors.New("获取账号信息失败：返回为空")
}

// downloadNativeFile 通过 upload.getFile 读取小文件（头像/缩略图），
// 命中 FILE_MIGRATE_x 时按既有 readNativeSample 的方式切到媒体 DC。
func downloadNativeFile(ctx context.Context, client *telegram.Client, location tg.InputFileLocationClass) ([]byte, error) {
	data, err := readNativeFileChunks(ctx, client.API(), location)
	if err == nil {
		return data, nil
	}
	dc := migrationDC(err)
	if dc <= 0 {
		return nil, err
	}
	invoker, invokerErr := client.MediaOnly(ctx, dc, 1)
	if invokerErr != nil {
		return nil, err
	}
	defer invoker.Close()
	return readNativeFileChunks(ctx, tg.NewClient(invoker), location)
}

func readNativeFileChunks(ctx context.Context, api *tg.Client, location tg.InputFileLocationClass) ([]byte, error) {
	data := []byte{}
	for int64(len(data)) < maxAvatarBytes {
		result, err := api.UploadGetFile(ctx, &tg.UploadGetFileRequest{
			Location: location,
			Offset:   int64(len(data)),
			Limit:    avatarChunkSize,
		})
		if err != nil {
			if len(data) > 0 {
				return data, nil
			}
			return nil, err
		}
		file, ok := result.(*tg.UploadFile)
		if !ok {
			if len(data) > 0 {
				return data, nil
			}
			return nil, fmt.Errorf("unexpected upload.getFile response: %T", result)
		}
		data = append(data, file.Bytes...)
		if len(file.Bytes) < avatarChunkSize {
			break
		}
	}
	return data, nil
}

// --- 小工具 ---------------------------------------------------------------

func clampChatLimit(raw string, fallback int, maximum int) int {
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || value <= 0 {
		return fallback
	}
	if value > maximum {
		return maximum
	}
	return value
}

func intFromQuery(raw string) int {
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || value < 0 {
		return 0
	}
	return value
}

func int64FromString(raw string) int64 {
	value, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil {
		return 0
	}
	return value
}

// chatInt / chatBool / chatString 是 chatapi 内部的宽松取值辅助：
// 既有 int64Value/boolValue/stringValue 返回 (值, ok) 二元组且对空串判定为 false，
// 不适合直接读取本文件构造的 map，故在此提供单返回值版本，不改动下载主链路的既有函数。
func chatInt(value any) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case string:
		return int(int64FromString(typed))
	}
	return 0
}

func chatBool(value any) bool {
	typed, _ := value.(bool)
	return typed
}

func chatString(value any) string {
	typed, _ := value.(string)
	return typed
}
