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
func readFileRangeWithMigration(ctx context.Context, client *telegram.Client, location tg.InputFileLocationClass, offset int64, limit int64) ([]byte, error) {
	data, err := readFileRange(ctx, client.API(), location, offset, limit)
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
func (a *App) readNativeMediaRangeOnAPI(ctx context.Context, client *telegram.Client, api *tg.Client, info nativePeerInfo, messageID int, thumb bool, meta *nativeMediaSource, offset int64, limit int64) ([]byte, error) {
	for attempt := 1; ; attempt++ {
		data, readErr := readFileRangeWithMigration(ctx, client, meta.Location, offset, limit)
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

// serveNativeMediaBlob 处理 /api/accounts/{accountID}/blob 请求。
// 2.6.68：整个请求在唯一一次 client.Run 内完成（peer/消息解析一次、
// 全部分块共享同一条连接）——gotd 的 Run 在同一 client 上只能执行一次，
// 此前 meta/head/每个分块各 Run 一次，第二次起必报
// 「client already closed: context canceled」（缩略图整页 502 的直接根因）。
func (a *App) serveNativeMediaBlob(w http.ResponseWriter, r *http.Request, client *telegram.Client, account NativeAccount, query url.Values) {
	ctx, cancel := context.WithTimeout(r.Context(), mediaBlobTimeout)
	defer cancel()

	peerID := strings.TrimSpace(query.Get("peer"))
	messageID := intFromQuery(query.Get("messageId"))
	if peerID == "" || messageID <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 peer 或 messageId 参数"})
		return
	}
	thumb := query.Get("thumb") == "1"

	// 错误分类：定位失败（peer/消息/尺寸选择）→ 404；字节读取失败 → 502；
	// 参数类（过大/Range 无效）保留原状态码。响应头已写出后不再返回 JSON。
	var failStatus int
	var failErr error
	headWritten := false
	runErr := client.Run(ctx, func(ctx context.Context) error {
		api := client.API()
		meta, info, err := a.fetchNativeMediaMetaOnAPI(ctx, api, account, peerID, messageID, thumb)
		if err != nil {
			failStatus, failErr = http.StatusNotFound, err
			return err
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
			return nil
		}
		start, end, isRange := parseMediaRange(r.Header.Get("Range"), meta.Size)
		if !isRange {
			start, end = 0, meta.Size-1
		}
		total := end - start + 1
		if !isRange && meta.Size > maxMediaBlobBytes {
			failStatus, failErr = http.StatusRequestEntityTooLarge, errors.New("媒体过大，请使用 Range 分片读取")
			return failErr
		}
		if total <= 0 {
			failStatus, failErr = http.StatusBadRequest, errors.New("Range 范围无效")
			return failErr
		}

		// 先读首块：读取失败时还能返回 JSON 错误，而不是已写出 200 头的半截响应。
		first := int64(mediaBlobChunkSize)
		if total < first {
			first = total
		}
		head, err := a.readNativeMediaRangeOnAPI(ctx, client, api, info, messageID, thumb, &meta, start, first)
		if err != nil {
			failStatus, failErr = http.StatusBadGateway, err
			return err
		}
		if len(head) == 0 {
			failStatus, failErr = http.StatusNotFound, errors.New("媒体内容为空")
			return failErr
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
			return nil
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
			chunk, err := a.readNativeMediaRangeOnAPI(ctx, client, api, info, messageID, thumb, &meta, start+sent, want)
			if err != nil {
				log.Printf("write media blob chunk failed: %v", err)
				return nil
			}
			if len(chunk) == 0 {
				return nil
			}
			if _, err := w.Write(chunk); err != nil {
				log.Printf("write media blob chunk failed: %v", err)
				return nil
			}
			sent += int64(len(chunk))
		}
		return nil
	})
	if headWritten {
		return
	}
	if failStatus == 0 {
		// Run 本身失败（连接建立/网络），没有更细的分类可用。
		failStatus, failErr = http.StatusBadGateway, runErr
	}
	if failErr != nil {
		writeJSON(w, failStatus, map[string]string{"error": failErr.Error()})
	}
}

func mediaBlobFileName(meta nativeMediaSource) string {
	name := strings.TrimSpace(meta.FileName)
	if name == "" {
		return "telegram-media"
	}
	return name
}
