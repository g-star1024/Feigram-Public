// Package enginemobile 暴露 Feigram Go MTProto 引擎给 Android（gomobile bind）。
// 当前为 Android 阶段 1 的接口契约与 gotd/td 交叉编译可行性验证；
// 真实引擎挂载需先把 downloader/cmd/feigram-downloader 的 package main
// 抽出可导入的 engine 包（该重构须通过 FPK Go 测试回归后再合并）。
package enginemobile

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/gotd/td/telegram"
)

// Engine 是 Android Kotlin 侧持有的原生引擎句柄。
type Engine struct {
	dataDir string
	version string
}

// NewEngine 在应用私有目录初始化引擎句柄。
func NewEngine(dataDir string, version string) (*Engine, error) {
	if dataDir == "" {
		return nil, fmt.Errorf("dataDir is required")
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "downloader"), 0o700); err != nil {
		return nil, err
	}
	// 引用 gotd/td，确保 gomobile 交叉编译覆盖真实 MTProto 依赖树。
	_ = telegram.Options{}
	return &Engine{dataDir: dataDir, version: version}, nil
}

// DataDir 返回引擎数据目录。
func (e *Engine) DataDir() string { return e.dataDir }

// Version 返回引擎版本。
func (e *Engine) Version() string { return e.version }

// Start 预留：抽出 engine 包后在此启动 Go HTTP 网关与 MTProto 下载器。
func (e *Engine) Start() error {
	return fmt.Errorf("engine binding is not wired yet: extract downloader engine package first")
}

// Stop 预留：停止引擎并释放会话。
func (e *Engine) Stop() error { return nil }
