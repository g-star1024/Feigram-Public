// 2.6.68：fnOS 宿主桥（@trimjs/web-app）。
// feigrampub 在 fnOS 上以桌面 iframe 窗口运行；SDK 仅在宿主环境内可连上桥，
// 独立浏览器/直连访问时 isStandaloneWeb=true，所有方法静默降级，不影响现有功能。
// 注意：fnOS 对第三方 web 应用不提供「最小化到托盘」的系统 API（窗口关闭按钮
// 归 fnOS 桌面宿主管），此处实现的 closest 等效行为是关闭前确认提示。

let hostPromise = null;

function getHost() {
  if (!hostPromise) {
    hostPromise = (async () => {
      try {
        const { TrimApp } = await import("@trimjs/web-app");
        const app = new TrimApp();
        // ready() 在无宿主环境下也会落定（isStandaloneWeb=true）；race 3s 防异常挂起。
        await Promise.race([
          Promise.resolve(app.ready()).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 3000))
        ]);
        return app.isStandaloneWeb ? null : app;
      } catch {
        return null;
      }
    })();
  }
  return hostPromise;
}

// applyCloseConfirmation 开启/关闭「关闭窗口前确认提示」。
// 返回是否真的作用到了宿主（false = 独立浏览器环境，无宿主桥）。
export async function applyCloseConfirmation(enabled) {
  const host = await getHost();
  if (!host) return false;
  try {
    if (enabled) {
      await host.setExitPageTips({
        title: "确定要关闭 Feigram 吗？",
        content: "后台下载与消息同步不受窗口关闭影响，可随时重新打开。"
      });
    } else {
      await host.setExitPageTips();
    }
    return true;
  } catch {
    return false;
  }
}
