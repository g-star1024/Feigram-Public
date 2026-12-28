// 内置应用凭据（混合模式，对齐 Unigram/Nekogram 的构建期注入范式）：
// - 凭据源头是 scripts/secrets/tg-api.json（gitignored，绝不入库）；
// - 构建脚本经 scripts/gen-builtin-api.js 生成 server/builtin-api.json 并打进发布产物
//   （FPK / Docker 镜像），最终用户安装即可登录，无需自行申请；
// - 从源码自构建的公开产物中没有该文件，自动回落「用户自带凭据」模式。
// 读取优先级（见 settings.js）：设置中心保存值 > 环境变量（fnOS 向导）> 内置凭据 > 空。
const fs = require("fs-extra");
const path = require("path");

const builtinPath =
  process.env.FEIGRAM_BUILTIN_API_FILE ||
  path.join(__dirname, "..", "builtin-api.json");

let cached = null;
let loaded = false;

async function builtinCredentials() {
  if (loaded) return cached;
  loaded = true;
  try {
    const raw = await fs.readJson(builtinPath);
    const apiId = String(raw.apiId ?? "").trim();
    const apiHash = String(raw.apiHash ?? "").trim();
    // 与 telegramService 的 put-your 占位守卫一致：残缺/占位凭据视为未内置。
    if (apiId && apiHash && !apiHash.includes("put-your")) {
      cached = { apiId: Number(apiId), apiHash };
    }
  } catch {
    cached = null;
  }
  return cached;
}

module.exports = { builtinCredentials };
