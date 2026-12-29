// Package enginemobile 暴露 Feigram Go MTProto 引擎与本地网关给 Android（gomobile bind）。
//
// 与共享内核的关系：
//
//	platforms/android/engine-mobile/gateway -> github.com/g-star1024/feigram-downloader/engine
//
// 所有 Telegram 登录/聊天/媒体/下载能力均来自 downloader/engine；本包仅负责
// gomobile 生命周期、Android 私有目录与内置凭据读取。
package enginemobile

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"sync"

	"github.com/g-star1024/feigram/platforms/android/engine-mobile/gateway"
)

// Engine 是 Android Kotlin 侧持有的原生引擎句柄。
type Engine struct {
	mu      sync.Mutex
	dataDir string
	version string
	gw      *gateway.Gateway
}

// NewEngine 在应用私有目录初始化引擎句柄。
func NewEngine(dataDir string, version string) (*Engine, error) {
	if dataDir == "" {
		return nil, fmt.Errorf("dataDir is required")
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "downloader"), 0o700); err != nil {
		return nil, err
	}
	return &Engine{dataDir: dataDir, version: version}, nil
}

// DataDir 返回引擎数据目录。
func (e *Engine) DataDir() string { return e.dataDir }

// Version 返回引擎版本。
func (e *Engine) Version() string { return e.version }

// Address 返回本地 HTTP 网关地址（127.0.0.1:port），Kotlin 侧据此加载 WebView。
func (e *Engine) Address() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.gw == nil {
		return ""
	}
	return e.gw.Addr()
}

// Start 启动 Go 网关与 MTProto 引擎，返回 127.0.0.1:<port> 地址。
// assetDir 为 Capacitor Web 资源解包目录（含 index.html 与内置凭据 builtin-api.json）；
// downloadDir 为 SAF 授权的可写下载根目录，允许为空（回落到应用私有目录）。
func (e *Engine) Start(assetDir string, downloadDir string, apiIDStr string, apiHash string) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.gw != nil {
		return e.gw.Addr(), nil
	}
	builtinID, builtinHash := readBuiltinCredentials(assetDir)
	apiID, _ := strconv.Atoi(apiIDStr)
	if apiID <= 0 {
		apiID = builtinID
	}
	if apiHash == "" {
		apiHash = builtinHash
	}
	gw, err := gateway.New(gateway.Options{
		DataDir:        e.dataDir,
		AssetDir:       assetDir,
		DownloadDir:    downloadDir,
		BuiltinAPIID:   apiID,
		BuiltinAPIHash: apiHash,
		Version:        e.version,
	})
	if err != nil {
		return "", err
	}
	e.gw = gw
	return gw.Addr(), nil
}

// SetDownloadDir 在 SAF 授权目录变化后热更新下载根目录。
func (e *Engine) SetDownloadDir(dir string) error {
	e.mu.Lock()
	gw := e.gw
	e.mu.Unlock()
	if gw == nil {
		return fmt.Errorf("engine not started")
	}
	return gw.SetDownloadDir(dir)
}

// DownloadDir 返回当前下载根目录。
func (e *Engine) DownloadDir() string {
	e.mu.Lock()
	gw := e.gw
	e.mu.Unlock()
	if gw == nil {
		return ""
	}
	return gw.DownloadDir()
}

// Stop 停止网关并释放引擎后台任务。
func (e *Engine) Stop() error {
	e.mu.Lock()
	gw := e.gw
	e.gw = nil
	e.mu.Unlock()
	if gw == nil {
		return nil
	}
	return gw.Close()
}

func readBuiltinCredentials(assetDir string) (int, string) {
	if assetDir == "" {
		return 0, ""
	}
	raw, err := os.ReadFile(filepath.Join(assetDir, "builtin-api.json"))
	if err != nil {
		return 0, ""
	}
	var payload struct {
		APIID   any    `json:"apiId"`
		APIHash string `json:"apiHash"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return 0, ""
	}
	id := 0
	switch v := payload.APIID.(type) {
	case float64:
		id = int(v)
	case string:
		id, _ = strconv.Atoi(v)
	}
	return id, payload.APIHash
}
