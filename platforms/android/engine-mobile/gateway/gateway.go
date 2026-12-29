// Package gateway 为 Android 提供单端口本地 Go 网关 shim。
//
// 设计目标：Android WebView 内没有 Node 运行时，因此由本包直接托管
// Capacitor 打包出的 React 静态资源、实现前端期望的 REST / Socket.IO v4 协议，
// 并把所有 Telegram MTProto 能力委托给共享的 github.com/g-star1024/feigram-downloader/engine。
// 仅监听 127.0.0.1 随机空闲端口，不对外暴露。
package gateway

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/g-star1024/feigram-downloader/engine"
)

const localUserID = "local"

// Options 由 Android Kotlin 前台服务通过 gomobile 注入。
type Options struct {
	DataDir        string
	AssetDir       string // Capacitor Web 资源目录（从 APK assets 解包到应用私有目录）
	DownloadDir    string // SAF 授权的可写下载根目录
	BuiltinAPIID   int
	BuiltinAPIHash string
	Version        string
}

// Gateway 是 Android 本地网关句柄。
type Gateway struct {
	opts          Options
	app           *engine.App
	engineHandler http.Handler
	hub           *socketHub
	ln            net.Listener
	srv           *http.Server
	startedAt     time.Time
	writeMu       sync.Mutex
}

// New 构造并启动 Android 本地网关，返回实际监听的 127.0.0.1 地址。
func New(opts Options) (*Gateway, error) {
	if opts.DataDir == "" {
		return nil, fmt.Errorf("dataDir is required")
	}
	if err := os.MkdirAll(opts.DataDir, 0o700); err != nil {
		return nil, err
	}
	if opts.DownloadDir != "" {
		if err := os.MkdirAll(opts.DownloadDir, 0o700); err != nil {
			log.Printf("[android-gateway] download dir unavailable: %v", err)
		}
	}
	engine.SetVersion(opts.Version)
	app, err := engine.NewApp(opts.DataDir)
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	g := &Gateway{
		opts:          opts,
		app:           app,
		engineHandler: engine.NewHandler(app),
		hub:           newSocketHub(),
		ln:            ln,
		startedAt:     time.Now(),
	}
	g.hub.gateway = g
	mux := http.NewServeMux()
	mux.HandleFunc("/socket.io/", g.hub.handleSocketIO)
	mux.HandleFunc("/api/", g.handleAPI)
	mux.HandleFunc("/health", g.handleHealth)
	mux.HandleFunc("/", g.handleStatic)

	g.srv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		if err := g.srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Printf("[android-gateway] serve: %v", err)
		}
	}()
	go g.eventBridge()
	log.Printf("[android-gateway] Feigram %s ready at http://%s", opts.Version, ln.Addr().String())
	return g, nil
}

// Addr 返回网关实际监听地址（127.0.0.1:port）。
func (g *Gateway) Addr() string {
	if g == nil || g.ln == nil {
		return ""
	}
	return g.ln.Addr().String()
}

// SetDownloadDir 在用户通过 SAF 授权目录后热更新下载根目录。
func (g *Gateway) SetDownloadDir(dir string) error {
	if dir == "" {
		return fmt.Errorf("empty download dir")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	g.writeMu.Lock()
	g.opts.DownloadDir = dir
	g.writeMu.Unlock()
	return nil
}

// DownloadDir 返回当前下载根目录。
func (g *Gateway) DownloadDir() string {
	g.writeMu.Lock()
	defer g.writeMu.Unlock()
	return g.opts.DownloadDir
}

// Close 停止 HTTP 网关与引擎后台任务。
func (g *Gateway) Close() error {
	g.hub.close()
	var first error
	if g.srv != nil {
		first = g.srv.Close()
	}
	if err := engine.Stop(); err != nil && first == nil {
		first = err
	}
	return first
}

func (g *Gateway) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"version":  g.opts.Version,
		"platform": "android",
		"addr":     g.Addr(),
		"uptime":   int(time.Since(g.startedAt).Seconds()),
		"download": g.DownloadDir(),
	})
}

// eventBridge 将引擎状态变化广播给已连接的前端（替代 Node Socket.IO 转发）。
func (g *Gateway) eventBridge() {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	last := ""
	for range ticker.C {
		raw, err := g.callEngine(http.MethodGet, "/api/state", nil)
		if err != nil {
			continue
		}
		// 仅在状态变化时推送，避免无谓的 WebView 重绘。
		payload := string(raw)
		if payload == last {
			continue
		}
		last = payload
		var state map[string]any
		if json.Unmarshal(raw, &state) == nil {
			tasks := state["tasks"]
			if tasks == nil {
				tasks = []any{}
			}
			g.hub.broadcast("download:update", tasks)
			g.hub.broadcast("native:account-changed", state["accounts"])
		}
	}
}

// callEngine 以进程内 HTTP 方式调用引擎路由（与独立 sidecar 完全同构，无网络跳转）。
func (g *Gateway) callEngine(method, path string, body []byte) ([]byte, error) {
	req, err := http.NewRequest(method, "http://engine.local"+path, strings.NewReader(string(body)))
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := newResponseRecorder()
	g.engineHandler.ServeHTTP(rec, req)
	if rec.code >= 400 {
		return rec.body.Bytes(), fmt.Errorf("engine %d: %s", rec.code, strings.TrimSpace(rec.body.String()))
	}
	return rec.body.Bytes(), nil
}

type responseRecorder struct {
	header http.Header
	code   int
	body   bytes.Buffer
}

func newResponseRecorder() *responseRecorder {
	return &responseRecorder{header: make(http.Header), code: http.StatusOK}
}

func (r *responseRecorder) Header() http.Header         { return r.header }
func (r *responseRecorder) Write(b []byte) (int, error) { return r.body.Write(b) }
func (r *responseRecorder) WriteHeader(code int)        { r.code = code }

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]any{"error": err.Error()})
}

// handleStatic 托管 Capacitor Web 资源，非文件请求回退 index.html（SPA 路由）。
func (g *Gateway) handleStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	assetDir := g.opts.AssetDir
	if assetDir == "" {
		http.Error(w, "web assets not mounted", http.StatusServiceUnavailable)
		return
	}
	clean := filepath.Clean("/" + r.URL.Path)
	rel := strings.TrimPrefix(clean, "/")
	if rel == "" || rel == "index.html" {
		g.serveIndex(w, r, assetDir)
		return
	}
	candidate := filepath.Join(assetDir, rel)
	if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
		http.ServeFile(w, r, candidate)
		return
	}
	g.serveIndex(w, r, assetDir)
}

// serveIndex 注入本机免密 token：Android 设备即单用户本机，无需再输入
// 飞牛账户/管理员密码，避免与共享 React UI 的 AuthGate 冲突。
func (g *Gateway) serveIndex(w http.ResponseWriter, r *http.Request, assetDir string) {
	index := filepath.Join(assetDir, "index.html")
	raw, err := os.ReadFile(index)
	if err != nil {
		http.Error(w, "index.html missing", http.StatusNotFound)
		return
	}
	const inject = `<script>
localStorage.setItem("feigrame.token","local-android");
window.FeigramAndroid = window.FeigramAndroid || {};
document.addEventListener("DOMContentLoaded", function(){
  if (document.getElementById("feigram-saf-btn")) return;
  var b = document.createElement("button");
  b.id = "feigram-saf-btn";
  b.textContent = "选择下载目录";
  b.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:99999;padding:8px 12px;border-radius:999px;border:1px solid #4f46e5;background:#4f46e5;color:#fff;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.3)";
  b.onclick = function(){ if (window.FeigramAndroid && window.FeigramAndroid.pickDownloadDir) window.FeigramAndroid.pickDownloadDir(); };
  document.body.appendChild(b);
});
</script>`
	content := string(raw)
	if idx := strings.Index(strings.ToLower(content), "</head>"); idx >= 0 {
		content = content[:idx] + inject + content[idx:]
	} else {
		content = inject + content
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, "index.html", time.Time{}, strings.NewReader(content))
}

// ensure fs imported for potential embed use (keep gateway portable across build tags).
var _ fs.FS
