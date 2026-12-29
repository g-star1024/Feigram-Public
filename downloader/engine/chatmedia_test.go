package engine

import (
	"testing"

	"github.com/gotd/td/tg"
)

// --- mediaLocationFromMessage ---------------------------------------------

func newTestDocument(id int64, mime string, size int64) *tg.Document {
	return &tg.Document{
		ID:            id,
		AccessHash:    987654321,
		FileReference: []byte("ref-bytes"),
		DCID:          2,
		MimeType:      mime,
		Size:          size,
		Attributes: []tg.DocumentAttributeClass{
			&tg.DocumentAttributeFilename{FileName: "clip.mp4"},
			&tg.DocumentAttributeVideo{Duration: 12, W: 640, H: 360},
		},
		Thumbs: []tg.PhotoSizeClass{
			&tg.PhotoSize{Type: "m", W: 320, H: 180, Size: 2048},
		},
	}
}

func documentTestMessage(doc *tg.Document) *tg.Message {
	media := &tg.MessageMediaDocument{}
	media.SetDocument(doc)
	message := &tg.Message{ID: 42}
	message.SetMedia(media)
	return message
}

func photoTestMessage(photo *tg.Photo) *tg.Message {
	media := &tg.MessageMediaPhoto{}
	media.SetPhoto(photo)
	message := &tg.Message{ID: 43}
	message.SetMedia(media)
	return message
}

func newTestPhoto() *tg.Photo {
	return &tg.Photo{
		ID:            555,
		AccessHash:    123456789,
		FileReference: []byte("photo-ref"),
		DCID:          2,
		Sizes: []tg.PhotoSizeClass{
			&tg.PhotoSize{Type: "s", W: 90, H: 90, Size: 900},
			&tg.PhotoSize{Type: "x", W: 1280, H: 960, Size: 128000},
			&tg.PhotoSize{Type: "m", W: 320, H: 240, Size: 32000},
		},
	}
}

func TestMediaLocationFromDocument(t *testing.T) {
	source, err := mediaLocationFromMessage(documentTestMessage(newTestDocument(11, "video/mp4", 4096)), false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	location, ok := source.Location.(*tg.InputDocumentFileLocation)
	if !ok {
		t.Fatalf("expected InputDocumentFileLocation, got %T", source.Location)
	}
	if location.ID != 11 || location.AccessHash != 987654321 {
		t.Fatalf("location mismatch: %+v", location)
	}
	if string(location.FileReference) != "ref-bytes" {
		t.Fatalf("file reference mismatch: %q", location.FileReference)
	}
	if location.ThumbSize != "" {
		t.Fatalf("full download must not set ThumbSize, got %q", location.ThumbSize)
	}
	if source.Size != 4096 || source.MimeType != "video/mp4" {
		t.Fatalf("meta mismatch: %+v", source)
	}
	if source.FileName != "clip.mp4" {
		t.Fatalf("expected filename from DocumentAttributeFilename, got %q", source.FileName)
	}
}

func TestMediaLocationFromDocumentPicksRealRasterThumb(t *testing.T) {
	// 2.6.66 回归：真实 thumbs 数组经常混入 PhotoStrippedSize（"i"，随消息内联）与
	// PhotoPathSize（"j"，矢量轮廓）。此前取最后一项拿到 PathSize 就报「暂无缩略图」，
	// 资源库缩略图整页 404；现在必须在真实光栅尺寸里选择。
	doc := newTestDocument(12, "video/mp4", 4096)
	doc.Thumbs = []tg.PhotoSizeClass{
		&tg.PhotoStrippedSize{Type: "i", Bytes: []byte{0x01, 0x02}},
		&tg.PhotoSize{Type: "m", W: 320, H: 180, Size: 2048},
		&tg.PhotoPathSize{Type: "j"},
	}
	source, err := mediaLocationFromMessage(documentTestMessage(doc), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	location := source.Location.(*tg.InputDocumentFileLocation)
	if location.ThumbSize != "m" {
		t.Fatalf("expected thumb size m, got %q", location.ThumbSize)
	}
	if source.Size != 2048 {
		t.Fatalf("thumb size should report thumb bytes, got %d", source.Size)
	}
}

func TestMediaLocationFromDocumentPrefersLargestRasterThumb(t *testing.T) {
	doc := newTestDocument(15, "video/mp4", 4096)
	doc.Thumbs = []tg.PhotoSizeClass{
		&tg.PhotoSize{Type: "s", W: 100, H: 56, Size: 512},
		&tg.PhotoSize{Type: "m", W: 320, H: 180, Size: 2048},
		&tg.PhotoSize{Type: "x", W: 800, H: 450, Size: 18432},
	}
	source, err := mediaLocationFromMessage(documentTestMessage(doc), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if source.Location.(*tg.InputDocumentFileLocation).ThumbSize != "x" {
		t.Fatal("expected largest raster thumb x")
	}
}

func TestMediaLocationFromDocumentProgressiveThumb(t *testing.T) {
	doc := newTestDocument(16, "video/mp4", 4096)
	doc.Thumbs = []tg.PhotoSizeClass{
		&tg.PhotoSizeProgressive{Type: "m", W: 320, H: 180, Sizes: []int{1024, 2048, 4096}},
	}
	source, err := mediaLocationFromMessage(documentTestMessage(doc), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	location := source.Location.(*tg.InputDocumentFileLocation)
	if location.ThumbSize != "m" || source.Size != 4096 {
		t.Fatalf("expected progressive thumb m/4096, got %q/%d", location.ThumbSize, source.Size)
	}
}

func TestMediaLocationFromDocumentWithoutThumb(t *testing.T) {
	doc := newTestDocument(13, "application/pdf", 1024)
	doc.Thumbs = nil
	if _, err := mediaLocationFromMessage(documentTestMessage(doc), true); err == nil {
		t.Fatal("expected error when document has no thumb")
	}
	// 只有内联条目（stripped/path）同样不可通过 getFile 拉取，必须报错由调用方兜底。
	doc.Thumbs = []tg.PhotoSizeClass{
		&tg.PhotoPathSize{Type: "j"},
	}
	if _, err := mediaLocationFromMessage(documentTestMessage(doc), true); err == nil {
		t.Fatal("expected error when document only has path thumb entries")
	}
}

func TestMediaLocationFromDocumentStrippedThumbFallback(t *testing.T) {
	// 2.6.67 回归：大量频道/机器人视频的 thumbs 里只有 PhotoStrippedSize（无真实
	// 光栅尺寸）——此前直接 404「暂无缩略图」，现在用 gotd thumbnail.Expand
	// 内联还原为 JPEG 直接返回（InlineBytes 快路径）。
	stripped := append([]byte{0x01, 0x28, 0x28, 0x29, 0x40, 0x1d, 0xff, 0x00}, make([]byte, 32)...)
	doc := newTestDocument(17, "video/mp4", 4096)
	doc.Thumbs = []tg.PhotoSizeClass{
		&tg.PhotoStrippedSize{Type: "i", Bytes: stripped},
		&tg.PhotoPathSize{Type: "j"},
	}
	source, err := mediaLocationFromMessage(documentTestMessage(doc), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if source.Location != nil {
		t.Fatal("stripped fallback must not carry a file location")
	}
	if len(source.InlineBytes) == 0 {
		t.Fatal("expected inline bytes from stripped thumb")
	}
	if source.InlineBytes[0] != 0xFF || source.InlineBytes[1] != 0xD8 {
		t.Fatal("expanded bytes must start with JPEG SOI")
	}
	if source.Size != int64(len(source.InlineBytes)) {
		t.Fatalf("size mismatch: %d vs %d", source.Size, len(source.InlineBytes))
	}
	if source.MimeType != "image/jpeg" {
		t.Fatalf("mime mismatch: %q", source.MimeType)
	}
}

func TestMediaLocationFromPhotoStrippedThumbFallback(t *testing.T) {
	stripped := append([]byte{0x01, 0x28, 0x28, 0x29, 0x40, 0x1d}, make([]byte, 24)...)
	photo := newTestPhoto()
	photo.Sizes = []tg.PhotoSizeClass{
		&tg.PhotoStrippedSize{Type: "i", Bytes: stripped},
		&tg.PhotoPathSize{Type: "j"},
	}
	source, err := mediaLocationFromMessage(photoTestMessage(photo), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if source.Location != nil || len(source.InlineBytes) == 0 {
		t.Fatalf("expected inline fallback, got location=%T inline=%d", source.Location, len(source.InlineBytes))
	}
	if source.InlineBytes[0] != 0xFF || source.InlineBytes[1] != 0xD8 {
		t.Fatal("expanded bytes must start with JPEG SOI")
	}
}

func TestExpandStrippedThumbIgnoresInvalid(t *testing.T) {
	if got := expandStrippedThumb(nil); got != nil {
		t.Fatal("nil sizes must yield nil")
	}
	// 非法 stripped 字节应静默返回 nil（Expand 报错被吞掉，调用方继续 404 兜底）。
	if got := expandStrippedThumb([]tg.PhotoSizeClass{&tg.PhotoStrippedSize{Type: "i", Bytes: []byte{0x7f, 0x00}}}); got != nil {
		t.Fatalf("invalid stripped must yield nil, got %d bytes", len(got))
	}
}

func TestMediaLocationFromPhotoPicksLargest(t *testing.T) {
	source, err := mediaLocationFromMessage(photoTestMessage(newTestPhoto()), false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	location, ok := source.Location.(*tg.InputPhotoFileLocation)
	if !ok {
		t.Fatalf("expected InputPhotoFileLocation, got %T", source.Location)
	}
	if location.ThumbSize != "x" {
		t.Fatalf("expected largest size x, got %q", location.ThumbSize)
	}
	if source.Size != 128000 {
		t.Fatalf("expected largest size bytes, got %d", source.Size)
	}
	if source.MimeType != "image/jpeg" {
		t.Fatalf("photo mime mismatch: %q", source.MimeType)
	}
}

func TestMediaLocationFromPhotoPicksSmallestForThumb(t *testing.T) {
	source, err := mediaLocationFromMessage(photoTestMessage(newTestPhoto()), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	location := source.Location.(*tg.InputPhotoFileLocation)
	if location.ThumbSize != "s" {
		t.Fatalf("expected smallest size s, got %q", location.ThumbSize)
	}
}

func TestMediaLocationFromPhotoAllProgressiveSizes(t *testing.T) {
	// 2.6.66 回归：现代 Telegram 照片的尺寸数组几乎全部是 progressive 条目，
	// 此前 photoTargetSize 只认 PhotoSize，照片缩略图一律「暂无缩略图」404。
	photo := newTestPhoto()
	photo.Sizes = []tg.PhotoSizeClass{
		&tg.PhotoSizeProgressive{Type: "s", W: 90, H: 90, Sizes: []int{900}},
		&tg.PhotoSizeProgressive{Type: "x", W: 1280, H: 960, Sizes: []int{64000, 128000}},
		&tg.PhotoSizeProgressive{Type: "m", W: 320, H: 240, Sizes: []int{16000, 32000}},
	}
	thumb, err := mediaLocationFromMessage(photoTestMessage(photo), true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if thumb.Location.(*tg.InputPhotoFileLocation).ThumbSize != "s" {
		t.Fatal("expected smallest progressive thumb s")
	}
	full, err := mediaLocationFromMessage(photoTestMessage(photo), false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if full.Location.(*tg.InputPhotoFileLocation).ThumbSize != "x" || full.Size != 128000 {
		t.Fatalf("expected largest progressive x/128000, got %q/%d", full.Location.(*tg.InputPhotoFileLocation).ThumbSize, full.Size)
	}
}

func TestMediaLocationRejectsMediaLessMessage(t *testing.T) {
	if _, err := mediaLocationFromMessage(&tg.Message{ID: 1}, false); err == nil {
		t.Fatal("expected error for message without media")
	}
	if _, err := mediaLocationFromMessage(nil, false); err == nil {
		t.Fatal("expected error for nil message")
	}
}

func TestDocumentFileNameFallback(t *testing.T) {
	doc := newTestDocument(14, "application/zip", 10)
	doc.Attributes = nil
	if got := documentFileName(doc); got != "document-14" {
		t.Fatalf("expected fallback filename, got %q", got)
	}
}

// --- parseMediaRange -------------------------------------------------------

func TestParseMediaRange(t *testing.T) {
	cases := []struct {
		name      string
		header    string
		size      int64
		wantStart int64
		wantEnd   int64
		wantRange bool
	}{
		{"no header", "", 1000, 0, 0, false},
		{"invalid unit", "items=0-10", 1000, 0, 0, false},
		{"empty", "bytes=", 1000, 0, 0, false},
		{"open ended", "bytes=500-", 1000, 500, 999, true},
		{"closed", "bytes=100-199", 1000, 100, 199, true},
		{"suffix", "bytes=-200", 1000, 800, 999, true},
		{"end clamped", "bytes=100-9999", 1000, 100, 999, true},
		{"start beyond size", "bytes=2000-", 1000, 0, 0, false},
		{"suffix larger than size", "bytes=-5000", 1000, 0, 999, true},
		{"zero size", "bytes=0-", 0, 0, 0, true},
	}
	for _, item := range cases {
		t.Run(item.name, func(t *testing.T) {
			start, end, isRange := parseMediaRange(item.header, item.size)
			if isRange != item.wantRange {
				t.Fatalf("isRange=%v want %v (start=%d end=%d)", isRange, item.wantRange, start, end)
			}
			if !item.wantRange {
				return
			}
			if start != item.wantStart || end != item.wantEnd {
				t.Fatalf("got [%d,%d] want [%d,%d]", start, end, item.wantStart, item.wantEnd)
			}
		})
	}
}

func TestParseMediaRangeReversedBounds(t *testing.T) {
	start, end, isRange := parseMediaRange("bytes=300-100", 1000)
	if !isRange || start != 300 || end != 300 {
		t.Fatalf("expected clamped single byte range, got [%d,%d] range=%v", start, end, isRange)
	}
}

func TestMediaBlobFileNameFallback(t *testing.T) {
	if got := mediaBlobFileName(nativeMediaSource{}); got != "telegram-media" {
		t.Fatalf("expected fallback name, got %q", got)
	}
	if got := mediaBlobFileName(nativeMediaSource{FileName: "a.mp4"}); got != "a.mp4" {
		t.Fatalf("expected given name, got %q", got)
	}
}

// 2.6.72：upload.getFile（未设 precise）要求 limit 是 4096 的倍数且 1MB 能被
// limit 整除。此前末块 ceil(want/4096) 会取到 4096×非2幂（如 28672）这类
// 非法值，服务端必回 LIMIT_INVALID——缩略图部分瓦片确定性失败。
func TestFileChunkLimitIsLegalUploadGetFileLimit(t *testing.T) {
	for _, limit := range fileChunkLimits {
		if limit%fileChunkAlign != 0 {
			t.Fatalf("档位 %d 不是 %d 的倍数", limit, fileChunkAlign)
		}
		if 1048576%limit != 0 {
			t.Fatalf("1MB 不能被档位 %d 整除", limit)
		}
	}
	cases := []int64{1, 12345, 20480, 28672, 524287, 524288}
	for _, want := range cases {
		got := fileChunkLimit(want)
		if got < want {
			t.Fatalf("fileChunkLimit(%d) = %d 小于 want", want, got)
		}
		if got%fileChunkAlign != 0 || 1048576%got != 0 {
			t.Fatalf("fileChunkLimit(%d) = %d 不是合法档位", want, got)
		}
	}
	if got := fileChunkLimit(1); got != 4096 {
		t.Fatalf("fileChunkLimit(1) = %d, want 4096", got)
	}
	if got := fileChunkLimit(524288); got != 524288 {
		t.Fatalf("fileChunkLimit(524288) = %d, want 524288", got)
	}
}
