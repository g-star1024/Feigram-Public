#!/usr/bin/env bash
# Feigram Android 原生本地引擎构建脚本（Capacitor + gomobile）
# 隔离约定：只读取共享内核；不改动 fnOS FPK / Docker / 桌面版任何文件。
set -euo pipefail

ANDROID_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${ANDROID_DIR}/../.." && pwd)"
VERSION="$(grep -E '^export APP_VERSION=' "${ROOT_DIR}/fnos-native-package/cmd/main" | sed -E 's/.*"([^"]+)".*/\1/')"
export VERSION
echo "[android] version=${VERSION}"

# 1) 共享前端与构建期凭据（与 FPK / 桌面版同源）
node "${ROOT_DIR}/scripts/gen-builtin-api.js"
if [ ! -d "${ROOT_DIR}/client/node_modules" ]; then
  npm --prefix "${ROOT_DIR}/client" ci
fi
npm --prefix "${ROOT_DIR}/client" run build

# 2) gomobile 绑定：把 Go MTProto 引擎编成 Android AAR
if ! command -v gomobile >/dev/null 2>&1; then
  echo "[android] installing gomobile tool..."
  go install golang.org/x/mobile/cmd/gomobile@latest
  export PATH="$(go env GOPATH)/bin:${PATH}"
fi
(
  cd "${ANDROID_DIR}/engine-mobile"
  go mod tidy
  gomobile bind -target=android -o "${ANDROID_DIR}/feigramengine.aar" .
)
mkdir -p "${ANDROID_DIR}/android/app/libs"
cp "${ANDROID_DIR}/feigramengine.aar" "${ANDROID_DIR}/android/app/libs/feigramengine.aar"

# 3) Capacitor 壳同步与 APK 构建
if [ ! -d "${ANDROID_DIR}/node_modules" ]; then
  npm --prefix "${ANDROID_DIR}" ci
fi
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
pkg.version = process.argv[2];
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "${ANDROID_DIR}/package.json" "${VERSION}"

(
  cd "${ANDROID_DIR}"
  env -u NODE_OPTIONS npx cap sync android
  # 构建期凭据随前端资源一起打进 APK，由 Go 网关解包读取（与 FPK/桌面同源）
  if [ -f "${ROOT_DIR}/server/builtin-api.json" ]; then
    cp "${ROOT_DIR}/server/builtin-api.json" \
      "${ANDROID_DIR}/android/app/src/main/assets/public/builtin-api.json"
  fi
  node -e '
const fs = require("fs");
const p = process.argv[1], v = process.argv[2];
let s = fs.readFileSync(p, "utf8");
s = s.replace(/versionName "[^"]*"/, `versionName "${v}"`);
s = s.replace(/versionCode \d+/, "versionCode " + (Number(v.replace(/[^0-9]/g, "")) || 1));
fs.writeFileSync(p, s);
' "${ANDROID_DIR}/android/app/build.gradle" "${VERSION}"
  cd android
  ./gradlew assembleDebug
)

echo "[android] APK:"
ls -lh "${ANDROID_DIR}/android/app/build/outputs/apk/debug/"*.apk
