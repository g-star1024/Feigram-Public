// Feigram Go MTProto 下载引擎独立入口。
// 所有业务实现位于 github.com/g-star1024/feigram-downloader/engine，
// Android Go 网关 shim 与 FPK/Docker/桌面 sidecar 共用同一份引擎代码。
// 构建期仍通过 -ldflags "-X main.version=${VERSION}" 注入版本号。
package main

import (
	"log"

	"github.com/g-star1024/feigram-downloader/engine"
)

var version = "dev"

func main() {
	engine.SetVersion(version)
	if err := engine.Run(); err != nil {
		log.Fatal(err)
	}
}
