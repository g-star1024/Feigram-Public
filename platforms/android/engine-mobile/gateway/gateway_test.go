package gateway

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"nhooyr.io/websocket"
)

func TestGatewaySmoke(t *testing.T) {
	root := t.TempDir()
	assets := filepath.Join(root, "assets")
	if err := os.MkdirAll(assets, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assets, "index.html"), []byte("<!doctype html><html><head><title>Feigram</title></head><body>ok</body></html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	gw, err := New(Options{
		DataDir:        filepath.Join(root, "data"),
		AssetDir:       assets,
		DownloadDir:    filepath.Join(root, "downloads"),
		BuiltinAPIID:   12345,
		BuiltinAPIHash: "test-hash",
		Version:        "2.6.78",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	base := "http://" + gw.Addr()
	client := &http.Client{Timeout: 10 * time.Second}

	get := func(path string) (int, string) {
		t.Helper()
		resp, err := client.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(raw)
	}

	code, html := get("/")
	if code != 200 || !strings.Contains(html, `localStorage.setItem("feigrame.token","local-android")`) {
		t.Fatalf("index inject failed: %d %s", code, html)
	}

	for _, path := range []string{"/api/me", "/api/settings", "/api/accounts", "/api/downloads", "/api/silent-cache", "/api/admin/downloader", "/api/admin/native-accounts", "/api/announcements"} {
		code, body := get(path)
		if code != 200 {
			t.Fatalf("GET %s => %d %s", path, code, body)
		}
	}
	_, settingsBody := get("/api/settings")
	var s localSettings
	if err := json.Unmarshal([]byte(settingsBody), &s); err != nil || s.TelegramAPIID != "12345" {
		t.Fatalf("builtin credentials not injected: %s", settingsBody)
	}

	// Engine.IO polling open packet
	code, open := get("/socket.io/?EIO=4&transport=polling")
	if code != 200 || !strings.HasPrefix(open, `0{"sid":"`) {
		t.Fatalf("polling handshake failed: %d %s", code, open)
	}

	// WebSocket connect + ack
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws://"+gw.Addr()+"/socket.io/?EIO=4&transport=websocket", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "bye")
	_, raw, err := conn.Read(ctx)
	if err != nil || !strings.HasPrefix(string(raw), "0{") {
		t.Fatalf("ws open: %v %s", err, raw)
	}
	if err := conn.Write(ctx, websocket.MessageText, []byte("40")); err != nil {
		t.Fatal(err)
	}
	_, raw, err = conn.Read(ctx)
	if err != nil || !strings.HasPrefix(string(raw), "40{") {
		t.Fatalf("ws connect: %v %s", err, raw)
	}
	if err := conn.Write(ctx, websocket.MessageText, []byte(`429["account:join","acc-1"]`)); err != nil {
		t.Fatal(err)
	}
	_, raw, err = conn.Read(ctx)
	if err != nil || !strings.HasPrefix(string(raw), "439[") {
		t.Fatalf("ws ack: %v %s", err, raw)
	}
}
