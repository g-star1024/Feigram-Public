package main

// M4.1 · Go 原生媒体字节流（替换 Node 侧 GramJS downloadMedia 与 /api/internal/media 桥）
//
// 背景：M4.2 之后已迁移到 Go 的账号（authMode=native）在 Node 侧拿不到 GramJS 客户端，
// getClientUnlocked 会以 409 直接拒绝，导致 downloadMedia / streamVideoMedia / mediaThumbnail
// 对 native 账号全部不可用——这是 M4.2 引入的功能回归。本文件把「按消息读取媒体字节」
// 平移到 Go 原生 MTProto，使 native 账号无需 GramJS 即可播放、预览与下载媒体。
//
// 路由（GET，挂在既有 /api/accounts/ 子树下）：
//   GET /api/accounts/{accountID}/blob?userId=&peer=&messageId=&thumb=1
//
// 支持 HTTP Range：带 Range 头时返回 206 + Content-Range，供视频拖动与分片播放；
// 不带 Range 时返回 200 全量字节（按块流式写出，不在内存中整份缓存）。

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gotd/td/telegram"
	"github.com/gotd/td/telegram/thumbnail"
	"github.com/gotd/td/tg"
)

const (
	mediaBlobChunkSize = 512 * 1024
	mediaBlobTimeout   = 180 * time.Second
	// maxMediaBlobBytes 是单次非 Range 请求允许读取的上限，避免大文件打爆内存。
	maxMediaBlobBytes = 256 * 1024 * 1024
)

// nativeMediaSource 描述一条消息媒体可供 upload.getFile 使用的定位信息。
// InlineBytes 非空表示缩略图字节已随消息内联下发（PhotoStrippedSize），
// 无需（也不能）再走 upload.getFile 拉取。
type nativeMediaSource struct {
	Location    tg.InputFileLocationClass
	Size        int64
	MimeType    string
	FileName    string
	DCID        int
	InlineBytes []byte
}

// mediaLocationFromMessage 从消息媒体构造 InputFileLocation。
//
// thumb=true 时取缩略图（供列表封面使用）；文档无缩略图时返回错误，
// 由调用方回退到整图拉取，与 Node 侧 mediaThumbnail 的既有行为保持一致。
func mediaLocationFromMessage(message *tg.Message, thumb bool) (nativeMediaSource, error) {
	if message == nil {
		return nativeMediaSource{}, errors.New("消息不存在")
	}
	media, ok := message.GetMedia()
	if !ok || media == nil {
		return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
	}
	switch typed := media.(type) {
	case *tg.MessageMediaDocument:
		doc, ok := typed.GetDocument()
		if !ok {
			return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
		}
		value, ok := doc.(*tg.Document)
		if !ok || value == nil {
			return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
		}
		thumbSize := ""
		size := value.Size
		if thumb {
			thumbSize, size = documentThumbSize(value)
			if thumbSize == "" {
				// 2.6.67：没有真实光栅尺寸时回退 stripped 内联缩略图——大量频道/机器人
				// 视频的 thumbs 里只有 PhotoStrippedSize（随消息下发的小图，不能走
				// upload.getFile，只能本地还原）。此前这里直接报「暂无缩略图」，
				// 资源库缩略图成片 404。
				if expanded := expandStrippedThumb(value.Thumbs); len(expanded) > 0 {
					return nativeMediaSource{
						InlineBytes: expanded,
						Size:        int64(len(expanded)),
						MimeType:    "image/jpeg",
						FileName:    documentFileName(value),
						DCID:        value.DCID,
					}, nil
				}
				return nativeMediaSource{}, errors.New("暂无缩略图")
			}
		}
		return nativeMediaSource{
			Location: &tg.InputDocumentFileLocation{
				ID:            value.ID,
				AccessHash:    value.AccessHash,
				FileReference: value.FileReference,
				ThumbSize:     thumbSize,
			},
			Size:     size,
			MimeType: value.MimeType,
			FileName: documentFileName(value),
			DCID:     value.DCID,
		}, nil
	case *tg.MessageMediaPhoto:
		photo, ok := typed.GetPhoto()
		if !ok {
			return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
		}
		value, ok := photo.(*tg.Photo)
		if !ok || value == nil {
			return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
		}
		thumbSize, sizeBytes := photoTargetSize(value, thumb)
		if thumbSize == "" {
			// 2.6.67：照片同样回退 stripped 内联缩略图（与文档分支同理）。
			if expanded := expandStrippedThumb(value.Sizes); len(expanded) > 0 {
				return nativeMediaSource{
					InlineBytes: expanded,
					Size:        int64(len(expanded)),
					MimeType:    "image/jpeg",
					FileName:    fmt.Sprintf("photo-%d.jpg", value.ID),
					DCID:        value.DCID,
				}, nil
			}
			return nativeMediaSource{}, errors.New("暂无缩略图")
		}
		return nativeMediaSource{
			Location: &tg.InputPhotoFileLocation{
				ID:            value.ID,
				AccessHash:    value.AccessHash,
				FileReference: value.FileReference,
				ThumbSize:     thumbSize,
			},
			Size:     sizeBytes,
			MimeType: "image/jpeg",
			FileName: fmt.Sprintf("photo-%d.jpg", value.ID),
			DCID:     value.DCID,
		}, nil
	}
	return nativeMediaSource{}, errors.New("这条消息没有可下载媒体")
}

// documentThumbSize 选取文档缩略图：在真实光栅尺寸（PhotoSize / PhotoSizeProgressive）
// 里取字节最多的一项。此前「取 thumbs 最后一项」的选择是 2.6.66 资源库缩略图全灭的
// 根因——Telegram 的 thumbs 数组经常混入 PhotoStrippedSize（"i"/"b"，strip 字节随消息
// 内联下发、不走 getFile）与 PhotoPathSize（"j"，矢量轮廓），它们不是可通过
// InputDocumentFileLocation.ThumbSize 拉取的尺寸；拿到它们就报「暂无缩略图」404，
// 资源库整页瓦片只剩渐变兜底。
func documentThumbSize(doc *tg.Document) (string, int64) {
	bestType := ""
	var bestBytes int64
	for _, entry := range doc.Thumbs {
		switch size := entry.(type) {
		case *tg.PhotoSize:
			if size == nil || size.Type == "" {
				continue
			}
			if int64(size.Size) > bestBytes {
				bestType, bestBytes = size.Type, int64(size.Size)
			}
		case *tg.PhotoSizeProgressive:
			if size == nil || size.Type == "" || len(size.Sizes) == 0 {
				continue
			}
			if progressive := int64(size.Sizes[len(size.Sizes)-1]); progressive > bestBytes {
				bestType, bestBytes = size.Type, progressive
			}
		}
	}
	return bestType, bestBytes
}

func documentFileName(doc *tg.Document) string {
	for _, attribute := range doc.Attributes {
		if typed, ok := attribute.(*tg.DocumentAttributeFilename); ok && typed != nil {
			return typed.FileName
		}
	}
	return fmt.Sprintf("document-%d", doc.ID)
}

// expandStrippedThumb 从尺寸列表中找 stripped 内联缩略图（PhotoStrippedSize，
// type "i"/"b"）并用 gotd thumbnail.Expand 还原为完整 JPEG 字节。
// 还原失败/不存在时返回 nil，由调用方继续报「暂无缩略图」。
func expandStrippedThumb(sizes []tg.PhotoSizeClass) []byte {
	for _, entry := range sizes {
		stripped, ok := entry.(*tg.PhotoStrippedSize)
		if !ok || stripped == nil || len(stripped.Bytes) < 3 {
			continue
		}
		expanded, err := thumbnail.Expand(stripped.Bytes)
		if err != nil || len(expanded) == 0 {
			continue
		}
		return expanded
	}
	return nil
}

// photoTargetSize 选取照片的目标尺寸：缩略图取最小，原图取最大。
// Telegram 的 InputPhotoFileLocation 必须给出一个真实存在的尺寸类型。
// 2.6.66：候选同时接受 PhotoSize 与 PhotoSizeProgressive——现代 Telegram 照片的
// 尺寸数组几乎全部是 progressive 条目，此前只认 PhotoSize 导致照片缩略图
// 一律「暂无缩略图」404。Stripped/Path 等内联条目不能通过 InputPhotoFileLocation
// 拉取，继续排除。
func photoTargetSize(photo *tg.Photo, thumb bool) (string, int64) {
	bestType := ""
	var bestArea, bestBytes int64
	for _, entry := range photo.Sizes {
		var sizeType string
		var w, h, bytes int64
		switch size := entry.(type) {
		case *tg.PhotoSize:
			if size == nil || size.Type == "" {
				continue
			}
			sizeType, w, h, bytes = size.Type, int64(size.W), int64(size.H), int64(size.Size)
		case *tg.PhotoSizeProgressive:
			if size == nil || size.Type == "" || len(size.Sizes) == 0 {
				continue
			}
			sizeType, w, h = size.Type, int64(size.W), int64(size.H)
			bytes = int64(size.Sizes[len(size.Sizes)-1])
		default:
			continue
		}
		area := w * h
		if bestType == "" {
			bestType, bestArea, bestBytes = sizeType, area, bytes
			continue
		}
		better := area > bestArea
		if thumb {
			better = area < bestArea
		}
		if better || (area == bestArea && bytes > bestBytes) {
			bestType, bestArea, bestBytes = sizeType, area, bytes
		}
	}
	if bestType == "" {
		return "", 0
	}
	return bestType, bestBytes
}

// readFileRange 按 [offset, offset+limit) 读取若干字节。
// 末端返回不足一块即视为读完；已读到数据时的读错误按「读到此为止」处理，
// 避免把最后一块的边界错误放大成整次请求失败。
//
// upload.getFile（未设 precise）的对齐约束（2.6.72 按官方文档修正）：
//   - offset 必须是 4096 的倍数；
//   - limit 必须是 4096 的倍数，且 1048576 (1MB) 必须能被 limit 整除——
//     即合法 limit 只有 4096/8192/…/512K/1M 这一串 2 的幂档位。
//
// 此前对末块做 ceil(want/4096) 向上取整（如 25600→28672 = 4096×7），取到
// 「4096 的倍数但非 1MB 因数」的值时服务端必回 LIMIT_INVALID——缩略图尺寸
// 各不相同，表现为部分瓦片确定性失败（2.6.71 日志实锤）。改为按档位向上取。
const fileChunkAlign = 4096

var fileChunkLimits = []int64{4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576}

// fileChunkLimit 取「不小于 want 的最小合法 limit 档位」。
// 请求档位略大于 want 是安全的：服务端在文件末尾截断返回，readFileRange
// 已有按返回字节数终止与裁剪的逻辑。
func fileChunkLimit(want int64) int64 {
	for _, limit := range fileChunkLimits {
		if limit >= want {
			return limit
		}
	}
	return fileChunkLimits[len(fileChunkLimits)-1]
}

func readFileRange(ctx context.Context, api *tg.Client, location tg.InputFileLocationClass, offset int64, limit int64) ([]byte, error) {
	aligned := offset - (offset % fileChunkAlign)
	skip := offset - aligned
	need := skip + limit
	data := make([]byte, 0, need)
	for int64(len(data)) < need {
		want := need - int64(len(data))
		chunk := int64(mediaBlobChunkSize)
		if want < chunk {
			chunk = fileChunkLimit(want)
		}
		result, err := api.UploadGetFile(ctx, &tg.UploadGetFileRequest{
			Location: location,
			Offset:   aligned + int64(len(data)),
			Limit:    int(chunk),
		})
		if err != nil {
			if len(data) > 0 {
				break
			}
			return nil, err
		}
		file, ok := result.(*tg.UploadFile)
		if !ok {
			if len(data) > 0 {
				break
			}
			return nil, fmt.Errorf("unexpected upload.getFile response: %T", result)
		}
		data = append(data, file.Bytes...)
		if len(file.Bytes) < int(chunk) {
			break
		}
	}
	// 裁剪到精确请求区间 [offset, offset+limit)。
	end := int64(len(data))
	if skip+limit < end {
		end = skip + limit
	}
	if skip >= int64(len(data)) || skip >= end {
		return []byte{}, nil
	}
	return data[skip:end], nil
}

// readFileRangeWithMigration 在命中 FILE_MIGRATE_x 时切到媒体 DC 重读。
// 2.6.73：MediaOnly 连接池按（账号,DC）缓存复用——gotd 的池每次创建都无条件
// exportAuthorization(dc)，而 Telegram 对 export auth 有严格限频。此前 blob
// 每请求新建 client + 每次迁移新建池 + defer Close，资源库一次渲染几十个瓦片
// 就是几十次 export auth 并发，直接把账号撞进 FLOOD_WAIT(1900)（2.6.72 日志
// 实锤），连带下载引擎切 DC4 也撞限流。池化后每个媒体 DC 只导出一次授权。
func (a *App) readFileRangeWithMigration(ctx context.Context, client *telegram.Client, poolKey string, location tg.InputFileLocationClass, offset int64, limit int64) ([]byte, error) {
	data, err := readFileRange(ctx, client.API(), location, offset, limit)
	if err == nil {
		return data, nil
	}
	dc := migrationDC(err)
	if dc <= 0 {
		return nil, err
	}
	dcKey := fmt.Sprintf("%s|dc%d", poolKey, dc)
	data, readErr := a.readFileRangeOnPool(ctx, client, dcKey, dc, location, offset, limit)
	if readErr != nil {
		// 把切换 DC 的真实失败原因（含 export auth FLOOD_WAIT 秒数）带进错误链，
		// 上层 floodWaitFromError / 闸门才能识别到这次限流。
		return nil, fmt.Errorf("%w（切换媒体 DC %d 读取失败：%v）", err, dc, readErr)
	}
	return data, nil
}

// readFileRangeOnPool 在缓存的媒体 DC 池上读取区间；缓存池所属的基础连接
// 可能已被重建（池内连接随之失效），此时丢弃重建一次再试。
func (a *App) readFileRangeOnPool(ctx context.Context, client *telegram.Client, dcKey string, dc int, location tg.InputFileLocationClass, offset int64, limit int64) ([]byte, error) {
	invoker, invokerErr := a.blobMediaInvoker(ctx, client, dcKey, dc)
	if invokerErr != nil {
		return nil, invokerErr
	}
	data, err := readFileRange(ctx, tg.NewClient(invoker), location, offset, limit)
	if err == nil || !chatPoolFatal(err) {
		return data, err
	}
	// 缓存池已死（基础连接重建过）：丢弃重建一次。
	a.dropBlobDCPool(dcKey)
	invoker, invokerErr = a.blobMediaInvoker(ctx, client, dcKey, dc)
	if invokerErr != nil {
		return nil, err
	}
	return readFileRange(ctx, tg.NewClient(invoker), location, offset, limit)
}

// fetchNativeMediaMetaOnAPI 在「已就绪连接」上解析媒体定位信息，不下载字节。
// 2.6.68：gotd 的 client.Run 在同一 client 实例上只能执行一次——此前 meta/head/
// 每个分块各自 Run，第二次起必报「client already closed: context canceled」，
// 所有需要真实 getFile 的缩略图（视频光栅/progressive 照片）100% 失败 502，
// 是资源库缩略图全灭的直接根因。现在所有媒体读取统一由调用方包一次 Run。
func (a *App) fetchNativeMediaMetaOnAPI(ctx context.Context, api *tg.Client, account NativeAccount, peerID string, messageID int, thumb bool) (nativeMediaSource, nativePeerInfo, error) {
	info, resolveErr := a.resolveNativePeer(ctx, api, account, peerID)
	if resolveErr != nil {
		return nativeMediaSource{}, nativePeerInfo{}, resolveErr
	}
	if err := ensureNativeMediaPeer(a, account, info); err != nil {
		return nativeMediaSource{}, nativePeerInfo{}, err
	}
	message, msgErr := a.fetchNativeMessageByID(ctx, api, info, messageID)
	if msgErr != nil {
		return nativeMediaSource{}, nativePeerInfo{}, msgErr
	}
	meta, err := mediaLocationFromMessage(message, thumb)
	if err != nil {
		return nativeMediaSource{}, nativePeerInfo{}, err
	}
	return meta, info, nil
}

// ensureNativeMediaPeer 占位：peer 解析已在 resolveNativePeer 完成，
// 保留此函数是为了让调用点显式表达「媒体读取依赖 peer 元数据」这一约束。
func ensureNativeMediaPeer(_ *App, _ NativeAccount, info nativePeerInfo) error {
	if strings.TrimSpace(info.PeerID) == "" {
		return errors.New("缺少 peer 参数")
	}
	return nil
}

// readNativeMediaRangeOnAPI 在「已就绪连接」上读取 [offset, offset+limit) 区间，
// 带 file_reference 过期续期：重新拉取消息拿到新 reference 后原地更新 meta
// （后续分块直接复用，不重复解析 peer/消息），受 allowFileReferenceRefresh 预算封顶。
func (a *App) readNativeMediaRangeOnAPI(ctx context.Context, client *telegram.Client, api *tg.Client, info nativePeerInfo, messageID int, thumb bool, meta *nativeMediaSource, poolKey string, offset int64, limit int64) ([]byte, error) {
	for attempt := 1; ; attempt++ {
		data, readErr := a.readFileRangeWithMigration(ctx, client, poolKey, meta.Location, offset, limit)
		if readErr == nil {
			return data, nil
		}
		if !isFileReferenceError(readErr) || !allowFileReferenceRefresh(attempt) {
			return nil, readErr
		}
		refreshed, refreshErr := a.fetchNativeMessageByID(ctx, api, info, messageID)
		if refreshErr != nil {
			return nil, readErr
		}
		newMeta, metaErr := mediaLocationFromMessage(refreshed, thumb)
		if metaErr != nil {
			return nil, readErr
		}
		*meta = newMeta
		if nativeFileRefRefreshHook != nil {
			if hookErr := nativeFileRefRefreshHook(attempt); hookErr != nil {
				return nil, hookErr
			}
		}
	}
}

// parseMediaRange 解析 Range 头，返回 [start, end] 闭区间与是否为 Range 请求。
// 非法或无法满足的 Range 一律退化为全量，避免向上传播 416 处理分支。
func parseMediaRange(header string, size int64) (int64, int64, bool) {
	raw := strings.TrimSpace(header)
	if !strings.HasPrefix(strings.ToLower(raw), "bytes=") {
		return 0, 0, false
	}
	body := strings.TrimSpace(raw[len("bytes="):])
	if body == "" {
		return 0, 0, false
	}
	parts := strings.SplitN(body, ",", 2)[0]
	parts = strings.TrimSpace(parts)
	dash := strings.Index(parts, "-")
	if dash < 0 {
		return 0, 0, false
	}
	startText := strings.TrimSpace(parts[:dash])
	endText := strings.TrimSpace(parts[dash+1:])
	start := int64(0)
	end := size - 1
	if startText != "" {
		value, err := strconv.ParseInt(startText, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		start = value
		if endText != "" {
			value, err := strconv.ParseInt(endText, 10, 64)
			if err != nil {
				return 0, 0, false
			}
			end = value
		}
	} else if endText != "" {
		suffix, err := strconv.ParseInt(endText, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		start = size - suffix
		if start < 0 {
			start = 0
		}
	} else {
		return 0, 0, false
	}
	if size > 0 {
		if start >= size {
			return 0, 0, false
		}
		if end >= size {
			end = size - 1
		}
	}
	if end < start {
		end = start
	}
	return start, end, true
}

// blobMaxConcurrency 是账号级 blob 并发上限：资源库一次渲染几十个瓦片时
// 最多 3 个真实传输同时进行，其余排队，避免并发新连接风暴重演。
const blobMaxConcurrency = 3

// blobFloodGateMinWait 是触发账号级限流闸门的最小等待秒数——更短的瞬时
// 限流不值得闸门（下次重试大概率就过了）。
const blobFloodGateMinWait = 10 * time.Second

// blobFloodRemaining 返回账号是否处于 FLOOD_WAIT 闸门期及剩余时长。
func (a *App) blobFloodRemaining(accountKey string) (time.Duration, bool) {
	a.blobFloodMu.Lock()
	defer a.blobFloodMu.Unlock()
	if a.blobFloodUntil == nil {
		return 0, false
	}
	until, ok := a.blobFloodUntil[accountKey]
	if !ok {
		return 0, false
	}
	remaining := time.Until(until)
	if remaining <= 0 {
		delete(a.blobFloodUntil, accountKey)
		return 0, false
	}
	return remaining, true
}

// setBlobFloodWait 在撞到 FLOOD_WAIT 时记录账号级恢复时间；期间 serveNativeMediaBlob
// 快速 429 返回，不再反复撞限流把惩罚越撞越长（2.6.72 日志：同一批瓦片每 10s
// 重撞一次，秒数从 1913 递减到 1863 仍打不完）。
func (a *App) setBlobFloodWait(accountKey string, seconds int) {
	wait := time.Duration(seconds) * time.Second
	if wait < blobFloodGateMinWait {
		return
	}
	if wait > floodWaitBackoffCap {
		wait = floodWaitBackoffCap
	}
	a.blobFloodMu.Lock()
	if a.blobFloodUntil == nil {
		a.blobFloodUntil = map[string]time.Time{}
	}
	until := time.Now().Add(wait)
	if existing, ok := a.blobFloodUntil[accountKey]; ok && existing.After(until) {
		until = existing
	}
	a.blobFloodUntil[accountKey] = until
	a.blobFloodMu.Unlock()
	log.Printf("blob FLOOD_WAIT 闸门：account=%s 等待 %ds（期间缩略图/媒体请求快速返回）", accountKey, int(wait.Seconds()))
}

// blobSemaphore 返回账号级 blob 并发闸（懒创建）。
func (a *App) blobSemaphore(accountKey string) chan struct{} {
	a.blobSemMu.Lock()
	defer a.blobSemMu.Unlock()
	if a.blobSems == nil {
		a.blobSems = map[string]chan struct{}{}
	}
	sem, ok := a.blobSems[accountKey]
	if !ok {
		sem = make(chan struct{}, blobMaxConcurrency)
		a.blobSems[accountKey] = sem
	}
	return sem
}

// serveNativeMediaBlob 处理 /api/accounts/{accountID}/blob 请求。
// 2.6.68：整个请求在唯一一次连接会话内完成（peer/消息解析一次、
// 全部分块共享同一条连接）——gotd 的 Run 在同一 client 上只能执行一次。
// 2.6.73：不再每请求 newTelegramClient + Run——改为复用账号级常驻 blob 连接
// （pooledChatEntry，key 前缀 blob| 与聊天查询连接同池不同键），并在入口加
// FLOOD_WAIT 闸门（429 快速返回）与账号级并发闸（≤3）。此前资源库一次渲染
// 几十个瓦片 = 几十条新连接并发 export auth，直接把账号送进 FLOOD_WAIT(1900)，
// 连带下载引擎切 DC4 也撞限流（2.6.72 日志实锤）。
func (a *App) serveNativeMediaBlob(w http.ResponseWriter, r *http.Request, account NativeAccount, apiHash string, query url.Values) {
	accountKey := nativeAccountKey(account.UserID, account.AccountID)

	// 闸门 1：限流保护期快速返回，不建任何连接。
	if remaining, blocked := a.blobFloodRemaining(accountKey); blocked {
		minutes := int(remaining.Minutes()) + 1
		w.Header().Set("Retry-After", strconv.Itoa(int(remaining.Seconds())+1))
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": fmt.Sprintf("Telegram 限流保护中（FLOOD_WAIT），约 %d 分钟后自动恢复，期间不再重复请求", minutes),
		})
		return
	}

	// 闸门 2：账号级并发 ≤ blobMaxConcurrency，其余请求排队（请求取消即退出）。
	sem := a.blobSemaphore(accountKey)
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	case <-r.Context().Done():
		return
	}

	// 复用常驻连接（就绪等待/失败重建/空闲清扫都在 pooledChatEntry 内完成）。
	entry, entryErr := a.pooledBlobEntry(account, apiHash)
	if entryErr != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": compactError(entryErr)})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), mediaBlobTimeout)
	defer cancel()
	failErr := a.serveNativeMediaBlobReady(ctx, w, r, entry.client, entry.api, account, query, "blob|"+accountKey)
	// 错误尾部：撞到 FLOOD_WAIT 就记录闸门（含跨 DC 迁移包一层的错误链）。
	if failErr != nil {
		if wait := floodWaitFromError(failErr); wait > 0 {
			a.setBlobFloodWait(accountKey, wait)
		}
	}
}

// serveNativeMediaBlobReady 在「已就绪的常驻连接」上处理 blob 字节流。
// 与 serveNativeMediaBlob 的唯一区别是不再自行 client.Run（2.6.68 约束：
// gotd 同一 client 实例只能 Run 一次，常驻连接的 Run 已由池接管）。
// 返回本次处理的失败错误（成功/已写出响应头时返回 nil），供闸门判定。
func (a *App) serveNativeMediaBlobReady(ctx context.Context, w http.ResponseWriter, r *http.Request, client *telegram.Client, api *tg.Client, account NativeAccount, query url.Values, poolKey string) error {
	peerID := strings.TrimSpace(query.Get("peer"))
	messageID := intFromQuery(query.Get("messageId"))
	if peerID == "" || messageID <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 peer 或 messageId 参数"})
		return nil
	}
	thumb := query.Get("thumb") == "1"

	// 错误分类：定位失败（peer/消息/尺寸选择）→ 404；字节读取失败 → 502；
	// 参数类（过大/Range 无效）保留原状态码。响应头已写出后不再返回 JSON。
	var failStatus int
	var failErr error
	headWritten := false
	func() {
		meta, info, err := a.fetchNativeMediaMetaOnAPI(ctx, api, account, peerID, messageID, thumb)
		if err != nil {
			failStatus, failErr = http.StatusNotFound, err
			return
		}
		// stripped 内联缩略图快路径——字节已随消息下发，直接返回，
		// 不再走 upload.getFile（stripped 数据本来就不能按位置拉取）。
		if thumb && len(meta.InlineBytes) > 0 {
			headers := w.Header()
			headers.Set("Content-Type", "image/jpeg")
			headers.Set("Content-Length", strconv.Itoa(len(meta.InlineBytes)))
			headers.Set("Cache-Control", "private, max-age=86400")
			headers.Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", mediaBlobFileName(meta)))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(meta.InlineBytes)
			headWritten = true
			return
		}
		start, end, isRange := parseMediaRange(r.Header.Get("Range"), meta.Size)
		if !isRange {
			start, end = 0, meta.Size-1
		}
		total := end - start + 1
		if !isRange && meta.Size > maxMediaBlobBytes {
			failStatus, failErr = http.StatusRequestEntityTooLarge, errors.New("媒体过大，请使用 Range 分片读取")
			return
		}
		if total <= 0 {
			failStatus, failErr = http.StatusBadRequest, errors.New("Range 范围无效")
			return
		}

		// 先读首块：读取失败时还能返回 JSON 错误，而不是已写出 200 头的半截响应。
		first := int64(mediaBlobChunkSize)
		if total < first {
			first = total
		}
		head, err := a.readNativeMediaRangeOnAPI(ctx, client, api, info, messageID, thumb, &meta, poolKey, start, first)
		if err != nil {
						failStatus, failErr = http.StatusBadGateway, err
			return
		}
		if len(head) == 0 {
			failStatus, failErr = http.StatusNotFound, errors.New("媒体内容为空")
			return
		}

		contentType := strings.TrimSpace(meta.MimeType)
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		headers := w.Header()
		headers.Set("Content-Type", contentType)
		headers.Set("Accept-Ranges", "bytes")
		headers.Set("Cache-Control", "private, max-age=86400")
		headers.Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", mediaBlobFileName(meta)))
		if isRange {
			headers.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, start+int64(len(head))-1, meta.Size))
			headers.Set("Content-Length", strconv.FormatInt(int64(len(head)), 10))
			w.WriteHeader(http.StatusPartialContent)
		} else {
			headers.Set("Content-Length", strconv.FormatInt(int64(len(head)), 10))
			w.WriteHeader(http.StatusOK)
		}
		if _, err := w.Write(head); err != nil {
			log.Printf("write media blob head failed: %v", err)
			headWritten = true
			return
		}
		headWritten = true

		// 首块之后的剩余区间按块续读，不在内存中整份缓存；
		// file_reference 过期续期在 readNativeMediaRangeOnAPI 内原地更新 meta。
		sent := int64(len(head))
		for sent < total {
			want := total - sent
			if want > mediaBlobChunkSize {
				want = mediaBlobChunkSize
			}
			chunk, err := a.readNativeMediaRangeOnAPI(ctx, client, api, info, messageID, thumb, &meta, poolKey, start+sent, want)
			if err != nil {
				log.Printf("write media blob chunk failed: %v", err)
				return
			}
			if len(chunk) == 0 {
				return
			}
			if _, err := w.Write(chunk); err != nil {
				log.Printf("write media blob chunk failed: %v", err)
				return
			}
			sent += int64(len(chunk))
		}
	}()
	if headWritten {
		return nil
	}
	if failStatus == 0 {
		// 没有更细的分类可用（理论上不会走到——所有失败路径都应已赋值 failStatus）。
		failStatus = http.StatusBadGateway
	}
	if failErr != nil {
		writeJSON(w, failStatus, map[string]string{"error": failErr.Error()})
	}
	return failErr
}

func mediaBlobFileName(meta nativeMediaSource) string {
	name := strings.TrimSpace(meta.FileName)
	if name == "" {
		return "telegram-media"
	}
	return name
}

// blobDCPoolTTL 缓存的媒体 DC 池空闲保留时长：超过后在下次访问时 Close。
const blobDCPoolTTL = 5 * time.Minute

type blobDCPool struct {
	invoker  telegram.CloseInvoker
	lastUsed time.Time
}

// blobMediaInvoker 取（或建立）key 对应的媒体 DC 连接池并保持常驻。
// gotd 的 MediaOnly 每次创建都无条件 exportAuthorization(dc)——连接池必须
// 跨请求缓存，否则每次读跨 DC 媒体都是一次新的授权导出（FLOOD_WAIT 根因）。
// miss 时持锁创建，保证同 key 并发请求只导出一次授权。
func (a *App) blobMediaInvoker(ctx context.Context, client *telegram.Client, poolKey string, dc int) (telegram.CloseInvoker, error) {
	a.blobDCMu.Lock()
	if a.blobDCPools == nil {
		a.blobDCPools = map[string]blobDCPool{}
	}
	var stale []telegram.CloseInvoker
	now := time.Now()
	for k, entry := range a.blobDCPools {
		if k != poolKey && now.Sub(entry.lastUsed) > blobDCPoolTTL {
			delete(a.blobDCPools, k)
			stale = append(stale, entry.invoker)
		}
	}
	if entry, ok := a.blobDCPools[poolKey]; ok {
		entry.lastUsed = now
		a.blobDCPools[poolKey] = entry
		a.blobDCMu.Unlock()
		for _, inv := range stale {
			_ = inv.Close()
		}
		return entry.invoker, nil
	}
	// miss：持锁建池（含 TCP+握手+export auth，经代理约 4~5s），同 key 的
	// 并发请求在此串行等待——这正是「只导出一次授权」的保证。
	invoker, err := client.MediaOnly(ctx, dc, 1)
	if err == nil {
		a.blobDCPools[poolKey] = blobDCPool{invoker: invoker, lastUsed: now}
	}
	a.blobDCMu.Unlock()
	for _, inv := range stale {
		_ = inv.Close()
	}
	if err != nil {
		return nil, err
	}
	return invoker, nil
}

// dropBlobDCPool 丢弃单个缓存池（池内连接已死时调用）。
func (a *App) dropBlobDCPool(poolKey string) {
	a.blobDCMu.Lock()
	entry, ok := a.blobDCPools[poolKey]
	if ok {
		delete(a.blobDCPools, poolKey)
	}
	a.blobDCMu.Unlock()
	if ok {
		_ = entry.invoker.Close()
	}
}

// dropBlobDCPools 在基础连接被丢弃/账号退出时，清掉该连接派生的所有 DC 池。
// prefix 匹配池 key 前缀（如 "blob|<accountKey>" 或聊天池用的 "<accountKey>"）。
func (a *App) dropBlobDCPools(prefix string) {
	a.blobDCMu.Lock()
	var sweep []telegram.CloseInvoker
	for k, entry := range a.blobDCPools {
		if strings.HasPrefix(k, prefix+"|") {
			delete(a.blobDCPools, k)
			sweep = append(sweep, entry.invoker)
		}
	}
	a.blobDCMu.Unlock()
	for _, inv := range sweep {
		_ = inv.Close()
	}
}
