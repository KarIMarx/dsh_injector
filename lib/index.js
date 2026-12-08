/**
 * dsh-prompt-injector — 宿主侧 Cordis 插件入口
 *
 * 适配 DeepSeek Harness 0.2.x：
 * - 零静态补丁、不修改 app.asar，卸载即无痕恢复
 * - 强依赖 systemPrompt，按需注入 webServer（兼容 headless 与 Web/Desktop 模式）
 * - 通过 webserver/index-inject 向宿主引导页面注入一次性随机 Token，保护本地管理 API
 */

import crypto from "node:crypto";
import { createPromptStore, DEFAULT_SETTINGS, normalizeSettings } from "./store.js";
import { installPromptInjector } from "./injector.js";
import { registerHttpRoutes, TOKEN_GLOBAL_NAME } from "./http.js";

export const name = "prompt-injector";

/** 仅强依赖 systemPrompt，webServer 通过 ctx.inject 按需挂载 */
export const inject = ["systemPrompt"];

export function apply(ctx, config = {}) {
  const cfg = config && typeof config === "object" ? config : {};
  const defaults = normalizeSettings(cfg, DEFAULT_SETTINGS);

  const store = createPromptStore({
    dshHome: typeof cfg.dshHome === "string" ? cfg.dshHome : undefined,
    dataDir: typeof cfg.dataDir === "string" ? cfg.dataDir : undefined,
    defaults,
  });

  const injectorHandle = installPromptInjector(ctx, store, {
    verbose: Boolean(cfg.verbose),
  });

  const mountWebSurface = (hostCtx) => {
    if (!hostCtx?.webServer) return;

    // 每次进程启动生成独立随机 Token，仅通过 Host 的 index-inject 下发给受信任页面
    const sessionToken = crypto.randomBytes(32).toString("hex");

    const bind = () => {
      const stopRoutes = registerHttpRoutes(hostCtx.webServer, store, injectorHandle, {
        sessionToken,
      });
      const stopInject =
        typeof hostCtx.on === "function"
          ? hostCtx.on("webserver/index-inject", (table) => {
              if (Array.isArray(table)) {
                table.push({
                  kind: "global",
                  name: TOKEN_GLOBAL_NAME,
                  value: sessionToken,
                });
              }
            })
          : null;

      return () => {
        if (typeof stopInject === "function") stopInject();
        if (typeof stopRoutes === "function") stopRoutes();
      };
    };

    if (typeof hostCtx.effect === "function") {
      hostCtx.effect(bind, "prompt-injector: http routes & token");
    } else {
      bind();
    }
  };

  // 当宿主存在 webServer 时（Web / Desktop 模式），自动挂载前端管理界面所需的本地 HTTP API
  if (typeof ctx.inject === "function") {
    ctx.inject(["webServer"], mountWebSurface);
  } else if (ctx.webServer) {
    mountWebSurface(ctx);
  }
}

export default {
  name,
  inject,
  apply,
};
