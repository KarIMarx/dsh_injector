/**
 * 宿主侧 HTTP API 路由模块
 *
 * 挂载于 ctx.webServer，仅接受来自本机 loopback 或同源/Electron 渲染窗口的请求。
 */

import crypto from "node:crypto";
import { isValidRuleId, estimateTokens } from "./store.js";

export const ROUTE_PREFIX = "/prompt-injector";
export const TOKEN_HEADER = "x-prompt-injector-token";
export const TOKEN_GLOBAL_NAME = "__DSH_PROMPT_INJECTOR_TOKEN__";

const MAX_BODY_BYTES = 512 * 1024;

/** 仅允许本机回环地址，防止跨站 DNS Rebinding 访问本地提示词与规则文件 */
function isLoopbackHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== "string") return false;
  const raw = hostHeader.trim().toLowerCase();
  // 处理 IPv6 [::1]:port 或 IPv4 127.0.0.1:port / localhost:port
  if (raw.startsWith("[::1]")) return true;
  const hostname = raw.split(":")[0];
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function isAllowedOrigin(originHeader) {
  if (!originHeader || typeof originHeader !== "string") return true;
  const raw = originHeader.trim().toLowerCase();
  if (raw === "null" || raw.startsWith("file://")) return true;
  try {
    const parsed = new URL(raw);
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function sendJson(res, status, payload, originHeader) {
  const text = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  if (originHeader && isAllowedOrigin(originHeader)) {
    res.setHeader("access-control-allow-origin", originHeader === "null" ? "*" : originHeader);
    res.setHeader("vary", "Origin");
  }
  res.setHeader("content-length", Buffer.byteLength(text));
  res.end(text);
}

function sendOptions(res, originHeader) {
  res.statusCode = 204;
  res.setHeader("cache-control", "no-store");
  if (originHeader && isAllowedOrigin(originHeader)) {
    res.setHeader("access-control-allow-origin", originHeader === "null" ? "*" : originHeader);
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", `content-type, ${TOKEN_HEADER}`);
    res.setHeader("vary", "Origin");
  }
  res.end();
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("请求体超过 512 KB 上限");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

/** 常量时间比对会话 Token，防止时序侧信道泄露 */
function tokensEqual(expected, received) {
  if (typeof expected !== "string" || typeof received !== "string") return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** 校验本地请求合法性（回环 Host + 合法 Origin + 一次性会话 Token） */
function checkRequestTrust(req, res, sessionToken, origin) {
  const host = req.headers?.host;
  if (host && !isLoopbackHost(host)) {
    sendJson(res, 403, { ok: false, error: "仅允许本机回环地址访问" }, origin);
    return false;
  }
  if (origin && !isAllowedOrigin(origin)) {
    sendJson(res, 403, { ok: false, error: "拒绝非本机来源请求" }, origin);
    return false;
  }
  if (sessionToken && req.method !== "OPTIONS") {
    const rawHeader = req.headers?.[TOKEN_HEADER];
    const received = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!tokensEqual(sessionToken, received)) {
      sendJson(res, 401, { ok: false, error: "缺少或无效的会话令牌（请刷新 DSH 页面后重试）" }, origin);
      return false;
    }
  }
  return true;
}

/**
 * 注册全部 `/prompt-injector/*` HTTP 路由
 */
export function registerHttpRoutes(webServer, store, injectorHandle, options = {}) {
  const sessionToken =
    typeof options?.sessionToken === "string" && options.sessionToken.length > 0
      ? options.sessionToken
      : null;
  const disposers = [];

  const register = (pathName, handler) => {
    const off = webServer.register({
      kind: "exact",
      path: pathName,
      handler: async (req, res) => {
        const origin = req.headers?.origin;
        if (req.method === "OPTIONS") {
          if (!checkRequestTrust(req, res, sessionToken, origin)) return;
          sendOptions(res, origin);
          return;
        }
        if (!checkRequestTrust(req, res, sessionToken, origin)) return;
        try {
          await handler(req, res, origin);
        } catch (err) {
          sendJson(
            res,
            500,
            { ok: false, error: err instanceof Error ? err.message : String(err) },
            origin,
          );
        }
      },
    });
    if (typeof off === "function") disposers.push(off);
  };

  // 1. 总览状态 + 最近装配诊断
  register(`${ROUTE_PREFIX}/status`, async (req, res, origin) => {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, origin);
      return;
    }
    const resolved = store.resolveEffectivePromptSync();
    const rules = await store.listRules();
    sendJson(
      res,
      200,
      {
        ok: true,
        version: "1.0.0",
        dataDir: store.rootDir,
        settings: resolved.settings,
        effective: {
          source: resolved.source,
          activeRuleId: resolved.activeRuleId,
          activeRuleName: resolved.activeRuleName,
          usedRuleId: resolved.usedRuleId,
          chars: resolved.chars,
          estimatedTokens: resolved.estimatedTokens,
          hasMain: resolved.text.length > 0,
          hasPost: resolved.postText.length > 0,
        },
        rulesCount: rules.length,
        lastAssembly: injectorHandle.getLastDiagnostic(),
      },
      origin,
    );
  });

  // 2. 读写运行时设置
  register(`${ROUTE_PREFIX}/settings`, async (req, res, origin) => {
    if (req.method === "GET") {
      sendJson(res, 200, { ok: true, settings: store.readSettingsSync() }, origin);
      return;
    }
    if (req.method === "POST") {
      const body = await readJsonBody(req);
      const settings = await store.saveSettings(body);
      const resolved = store.resolveEffectivePromptSync();
      sendJson(
        res,
        200,
        {
          ok: true,
          settings,
          effective: {
            source: resolved.source,
            chars: resolved.chars,
            estimatedTokens: resolved.estimatedTokens,
          },
        },
        origin,
      );
      return;
    }
    sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, origin);
  });

  // 3. 读写主提示词与后置提示词
  register(`${ROUTE_PREFIX}/prompt`, async (req, res, origin) => {
    if (req.method === "GET") {
      const resolved = store.resolveEffectivePromptSync();
      sendJson(
        res,
        200,
        {
          ok: true,
          prompt: store.readPromptSync(),
          postPrompt: resolved.settings.postPrompt,
          effective: {
            source: resolved.source,
            activeRuleId: resolved.activeRuleId,
            activeRuleName: resolved.activeRuleName,
            chars: resolved.chars,
            estimatedTokens: resolved.estimatedTokens,
          },
        },
        origin,
      );
      return;
    }
    if (req.method === "POST") {
      const body = await readJsonBody(req);
      if (typeof body.prompt === "string") {
        await store.savePrompt(body.prompt);
      }
      if (typeof body.postPrompt === "string") {
        await store.saveSettings({ postPrompt: body.postPrompt });
      }
      const resolved = store.resolveEffectivePromptSync();
      sendJson(
        res,
        200,
        {
          ok: true,
          prompt: store.readPromptSync(),
          postPrompt: resolved.settings.postPrompt,
          effective: {
            source: resolved.source,
            activeRuleId: resolved.activeRuleId,
            activeRuleName: resolved.activeRuleName,
            chars: resolved.chars,
            estimatedTokens: resolved.estimatedTokens,
          },
        },
        origin,
      );
      return;
    }
    sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, origin);
  });

  // 4. 规则集 CRUD 与激活切换
  register(`${ROUTE_PREFIX}/rules`, async (req, res, origin) => {
    if (req.method === "GET") {
      const rules = await store.listRules();
      sendJson(
        res,
        200,
        { ok: true, rules, active: store.readActiveRuleIdSync() },
        origin,
      );
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, origin);
      return;
    }
    const body = await readJsonBody(req);
    const op = String(body.op || "status");

    if (op === "status") {
      const rules = await store.listRules();
      sendJson(res, 200, { ok: true, rules, active: store.readActiveRuleIdSync() }, origin);
      return;
    }
    if (op === "read") {
      const id = String(body.id || "");
      if (!isValidRuleId(id)) {
        sendJson(res, 400, { ok: false, error: "非法的规则 ID" }, origin);
        return;
      }
      const rule = await store.readRule(id);
      if (!rule) {
        sendJson(res, 404, { ok: false, error: `规则不存在: ${id}` }, origin);
        return;
      }
      sendJson(res, 200, { ok: true, ...rule }, origin);
      return;
    }
    if (op === "save") {
      const id = String(body.id || "").trim();
      if (!isValidRuleId(id)) {
        sendJson(
          res,
          400,
          { ok: false, error: "规则 ID 需以字母或数字开头，仅允许字母/数字/._-（1-64位）" },
          origin,
        );
        return;
      }
      const saved = await store.saveRule(id, typeof body.content === "string" ? body.content : "", {
        name: body.name,
        description: body.description,
      });
      const rules = await store.listRules();
      sendJson(res, 200, { ok: true, saved, rules, active: store.readActiveRuleIdSync() }, origin);
      return;
    }
    if (op === "activate") {
      const id = String(body.id || "").trim();
      await store.setActiveRule(id);
      const rules = await store.listRules();
      sendJson(res, 200, { ok: true, rules, active: store.readActiveRuleIdSync() }, origin);
      return;
    }
    if (op === "deactivate") {
      await store.setActiveRule(null);
      const rules = await store.listRules();
      sendJson(res, 200, { ok: true, rules, active: null }, origin);
      return;
    }
    if (op === "delete") {
      const id = String(body.id || "").trim();
      if (!isValidRuleId(id)) {
        sendJson(res, 400, { ok: false, error: "非法的规则 ID" }, origin);
        return;
      }
      await store.deleteRule(id);
      const rules = await store.listRules();
      sendJson(res, 200, { ok: true, rules, active: store.readActiveRuleIdSync() }, origin);
      return;
    }

    sendJson(res, 400, { ok: false, error: `未知操作: ${op}` }, origin);
  });

  // 5. 即时预览最终会注入的提示词文本
  register(`${ROUTE_PREFIX}/preview`, async (req, res, origin) => {
    if (req.method !== "GET" && req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, origin);
      return;
    }
    const resolved = store.resolveEffectivePromptSync();
    const sections = [];
    if (resolved.settings.enabled && resolved.text) {
      sections.push({
        name: "prompt-injector:main",
        order: resolved.settings.order,
        chars: resolved.text.length,
        estimatedTokens: estimateTokens(resolved.text),
        text: resolved.text,
      });
    }
    if (resolved.settings.enabled && resolved.postText) {
      sections.push({
        name: "prompt-injector:post",
        order: resolved.settings.postOrder,
        chars: resolved.postText.length,
        estimatedTokens: estimateTokens(resolved.postText),
        text: resolved.postText,
      });
    }
    sendJson(
      res,
      200,
      {
        ok: true,
        enabled: resolved.settings.enabled,
        source: resolved.source,
        totalChars: resolved.chars,
        estimatedTokens: resolved.estimatedTokens,
        sections,
      },
      origin,
    );
  });

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      try {
        disposers[i]();
      } catch {
        // 忽略清理异常
      }
    }
  };
}
