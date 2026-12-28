#!/usr/bin/env node
// 构建期凭据注入（2.6.78 混合模式）：
//   源头（三选一，按优先级）：
//     1. 环境变量 BUILTIN_TELEGRAM_API_ID / BUILTIN_TELEGRAM_API_HASH（CI GitHub Actions Secrets 用）
//     2. scripts/secrets/tg-api.json（本地构建用，gitignored）
//   产物：server/builtin-api.json（gitignored），由 Dockerfile/FPK 打包脚本带入发布产物。
//   两者都缺失时生成空占位——公开源码构建回落「用户自带凭据」模式，构建不失败。
// 仅用 Node 内置模块，构建环境无需先装依赖。
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const secretPath = path.join(root, "scripts", "secrets", "tg-api.json");
const outPath = path.join(root, "server", "builtin-api.json");

function main() {
  let apiId = String(process.env.BUILTIN_TELEGRAM_API_ID || "").trim();
  let apiHash = String(process.env.BUILTIN_TELEGRAM_API_HASH || "").trim();
  let source = apiId && apiHash ? "env" : "";
  if (!(apiId && apiHash)) {
    try {
      const raw = JSON.parse(fs.readFileSync(secretPath, "utf8"));
      apiId = String(raw.apiId ?? "").trim();
      apiHash = String(raw.apiHash ?? "").trim();
      source = apiId && apiHash ? "secret-file" : "";
    } catch {
      // 无 secret 文件 → 空占位
    }
  }
  if (apiHash.includes("put-your")) {
    console.warn("[gen-builtin-api] secret 中仍是占位符（put-your-*），按未配置处理");
    apiId = "";
    apiHash = "";
    source = "";
  }
  fs.writeFileSync(outPath, JSON.stringify({ apiId, apiHash }, null, 2) + "\n");
  console.log(
    `[gen-builtin-api] ${outPath} (apiId: ${apiId ? "configured" : "empty"}, source: ${source || "none"})`
  );
}

main();
