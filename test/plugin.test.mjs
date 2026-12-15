import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { createPromptStore } from "../lib/store.js";
import { installPromptInjector, MAIN_SECTION_NAME, POST_SECTION_NAME } from "../lib/injector.js";
import { TOKEN_HEADER, TOKEN_GLOBAL_NAME } from "../lib/http.js";
import plugin from "../lib/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pi-test-"));
}

/** 模拟一个精简但忠实于 DSH 0.2.2-rc.5 语义的 SystemPrompt + Cordis Context */
function createMockCordisContext() {
  const sections = new Map();
  const waterfallHooks = [];
  const indexInjectHooks = [];
  const effects = [];
  const routes = new Map();

  const systemPrompt = {
    section(def) {
      sections.set(def.name, def);
      return () => sections.delete(def.name);
    },
    async assemble(context = {}) {
      const sorted = [...sections.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      let completeSection = null;
      const assembledSections = sorted.map((s) => {
        const text = typeof s.text === "function" ? s.text(context) : s.text;
        const item = { name: s.name, text, interpolate: s.interpolate };
        if (s.complete === true) completeSection = { ...item };
        return item;
      });

      const baseAssembly = { sections: assembledSections, contexts: [], variables: {}, tools: [] };

      // 依次执行 waterfall
      const runChain = async (idx, current) => {
        if (idx >= waterfallHooks.length) return current;
        const hook = waterfallHooks[idx];
        return hook(current, context, () => runChain(idx + 1, current));
      };
      const afterWaterfall = await runChain(0, baseAssembly);

      // 忠实复现 DSH 0.2.2-rc.5 的 complete:true 行为：在 waterfall 之后用独占段覆盖 sections
      if (completeSection) {
        return { ...afterWaterfall, sections: [completeSection] };
      }
      return afterWaterfall;
    },
  };

  const webServer = {
    register(spec) {
      routes.set(spec.path, spec.handler);
      return () => routes.delete(spec.path);
    },
  };

  const ctx = {
    systemPrompt,
    webServer,
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === "function") effects.push(dispose);
    },
    on(event, listener, opts = {}) {
      if (event === "system-prompt/assemble") {
        if (opts.prepend) waterfallHooks.unshift(listener);
        else waterfallHooks.push(listener);
        return () => {
          const i = waterfallHooks.indexOf(listener);
          if (i >= 0) waterfallHooks.splice(i, 1);
        };
      }
      if (event === "webserver/index-inject") {
        indexInjectHooks.push(listener);
        return () => {
          const i = indexInjectHooks.indexOf(listener);
          if (i >= 0) indexInjectHooks.splice(i, 1);
        };
      }
      return () => {};
    },
    collectIndexInjections() {
      const table = [];
      for (const listener of indexInjectHooks) listener(table);
      return table;
    },
    inject(deps, cb) {
      if (deps.includes("webServer")) cb(ctx);
    },
    disposeAll() {
      for (let i = effects.length - 1; i >= 0; i -= 1) effects[i]();
      effects.length = 0;
    },
    routes,
  };

  return ctx;
}

/** 调用模拟 HTTP 路由 */
async function callRoute(routes, pathName, { method = "GET", headers = {}, body = null } = {}) {
  const handler = routes.get(pathName);
  assert.ok(handler, `路由未注册: ${pathName}`);

  const payload = body === null ? "" : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload, "utf8")] : []);
  req.method = method;
  req.url = pathName;
  req.headers = { host: "127.0.0.1:3080", ...headers };

  let statusCode = 200;
  const resHeaders = {};
  let rawBody = "";

  const res = {
    set statusCode(code) {
      statusCode = code;
    },
    get statusCode() {
      return statusCode;
    },
    setHeader(k, v) {
      resHeaders[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) rawBody += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    },
  };

  await handler(req, res);
  return {
    status: statusCode,
    headers: resHeaders,
    json: rawBody ? JSON.parse(rawBody) : null,
  };
}

test("Store：规则集 CRUD、防路径穿越与三种注入模式（fallback / combine / rule-only）", async () => {
  const tmp = makeTempDir();
  try {
    const store = createPromptStore({ dataDir: tmp });

    // 非法 ID 应拒绝
    await assert.rejects(() => store.saveRule("../escape", "bad"), /规则 ID/);

    // 新建并启用规则
    await store.saveRule("style-guide", "始终使用简体中文回答。", {
      name: "中文风格规范",
      description: "统一回答语言与排版",
    });
    await store.setActiveRule("style-guide");

    // 1. fallback 模式：主提示词为空时回退规则集
    let eff = store.resolveEffectivePromptSync();
    assert.equal(eff.source, "rule");
    assert.equal(eff.usedRuleId, "style-guide");
    assert.equal(eff.text, "始终使用简体中文回答。");

    // 写入主提示词后，fallback 模式优先主提示词
    await store.savePrompt("你是资深架构师，先给结论再展开。");
    eff = store.resolveEffectivePromptSync();
    assert.equal(eff.source, "prompt");
    assert.equal(eff.text, "你是资深架构师，先给结论再展开。");

    // 2. combine 模式：合并主提示词 + 规则集
    await store.saveSettings({ injectMode: "combine", postPrompt: "最后附带核查清单。" });
    eff = store.resolveEffectivePromptSync();
    assert.equal(eff.source, "combined");
    assert.match(eff.text, /资深架构师/);
    assert.match(eff.text, /简体中文/);
    assert.equal(eff.postText, "最后附带核查清单。");

    // 3. rule-only 模式：仅注入规则集
    await store.saveSettings({ injectMode: "rule-only" });
    eff = store.resolveEffectivePromptSync();
    assert.equal(eff.source, "rule");
    assert.equal(eff.text, "始终使用简体中文回答。");

    // 删除当前激活规则应自动清空激活态
    await store.deleteRule("style-guide");
    assert.equal(store.readActiveRuleIdSync(), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Injector：热注入、去除 harness:identity、穿透 complete:true 与卸载无痕还原", async () => {
  const tmp = makeTempDir();
  try {
    const store = createPromptStore({ dataDir: tmp });
    const ctx = createMockCordisContext();

    // 模拟宿主内置段
    ctx.systemPrompt.section({
      name: "harness:identity",
      order: -1000,
      text: "You are an AI agent powered by DeepSeek Harness.",
    });
    ctx.systemPrompt.section({
      name: "deployment:persona-prefix",
      order: 0,
      text: "Default persona.",
    });

    const originalAssemble = ctx.systemPrompt.assemble;
    const handle = installPromptInjector(ctx, store);

    await store.savePrompt("自定义系统提示词，支持保留 {{literal_var}}。");
    await store.saveSettings({
      enabled: true,
      order: -500,
      postOrder: 10500,
      postPrompt: "后置补充约束。",
      stripDefaultIdentity: true,
      penetrateComplete: true,
    });

    // 验证常规 assemble：移除 harness:identity，主提示词在头部，后置提示词在尾部
    let assembled = await ctx.systemPrompt.assemble();
    const names = assembled.sections.map((s) => s.name);
    assert.ok(!names.includes("harness:identity"), "应移除 harness:identity");
    assert.equal(names[0], MAIN_SECTION_NAME, "order < 0 应排在头部");
    assert.equal(names[names.length - 1], POST_SECTION_NAME, "后置段应排在尾部");
    assert.equal(assembled.sections[0].interpolate, false);

    // 诊断信息应记录最新快照
    const diag = handle.getLastDiagnostic();
    assert.equal(diag.sectionCount, 3);
    assert.ok(diag.sections.some((s) => s.injectedByPlugin));

    // 验证穿透 complete:true 独占段
    const disposeExclusive = ctx.systemPrompt.section({
      name: "exclusive:persona",
      order: 10,
      complete: true,
      text: "Exclusive persona only.",
    });
    assembled = await ctx.systemPrompt.assemble();
    assert.ok(
      assembled.sections.some((s) => s.name === MAIN_SECTION_NAME && s.text.includes("自定义系统提示词")),
      "开启 penetrateComplete 时应穿透 complete:true 补回主提示词",
    );
    disposeExclusive();

    // 验证卸载后无痕恢复原 assemble 方法
    ctx.disposeAll();
    assert.equal(ctx.systemPrompt.assemble, originalAssemble);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("HTTP 路由：一次性 Token 鉴权、正常 API 读写与跨站/非回环 Host 拦截", async () => {
  const tmp = makeTempDir();
  try {
    const ctx = createMockCordisContext();
    plugin.apply(ctx, { dataDir: tmp });

    // 从 webserver/index-inject 收集一次性会话 Token
    const injections = ctx.collectIndexInjections();
    const tokenRow = injections.find((r) => r.kind === "global" && r.name === TOKEN_GLOBAL_NAME);
    assert.ok(tokenRow && typeof tokenRow.value === "string" && tokenRow.value.length === 64, "应注入 64 位十六进制随机令牌");
    const authHeaders = { [TOKEN_HEADER]: tokenRow.value };

    // 缺少 Token 或伪造 Token 应返回 401（阻断 sandboxed iframe Origin: null 跨站读写）
    const noToken = await callRoute(ctx.routes, "/prompt-injector/status", {
      headers: { origin: "null" },
    });
    assert.equal(noToken.status, 401);

    const badToken = await callRoute(ctx.routes, "/prompt-injector/status", {
      headers: { [TOKEN_HEADER]: "0".repeat(64) },
    });
    assert.equal(badToken.status, 401);

    // 拒绝非回环 Host
    const badHost = await callRoute(ctx.routes, "/prompt-injector/status", {
      headers: { host: "evil.example.com", ...authHeaders },
    });
    assert.equal(badHost.status, 403);

    // 拒绝跨站 Origin
    const badOrigin = await callRoute(ctx.routes, "/prompt-injector/status", {
      headers: { origin: "https://attacker.example", ...authHeaders },
    });
    assert.equal(badOrigin.status, 403);

    // 正常保存提示词与规则（带正确会话令牌）
    const saveRes = await callRoute(ctx.routes, "/prompt-injector/prompt", {
      method: "POST",
      headers: authHeaders,
      body: { prompt: "Hello DSH 0.2.2", postPrompt: "End." },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.prompt, "Hello DSH 0.2.2");

    const ruleRes = await callRoute(ctx.routes, "/prompt-injector/rules", {
      method: "POST",
      headers: authHeaders,
      body: { op: "save", id: "r1", name: "规则一", content: "正文内容" },
    });
    assert.equal(ruleRes.status, 200);
    assert.equal(ruleRes.json.rules.length, 1);

    const previewRes = await callRoute(ctx.routes, "/prompt-injector/preview", {
      method: "POST",
      headers: authHeaders,
      body: {},
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.json.sections.length, 2);

    ctx.disposeAll();
    assert.equal(ctx.routes.size, 0, "卸载时应自动清理所有 HTTP 路由");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Client UI：可被 __ModuleLoader__ 正确加载并注册 settings.section 与图标", () => {
  const clientCode = fs.readFileSync(path.join(ROOT, "lib", "client.js"), "utf8");
  let loadedEntry = null;

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedEntry = entry;
        },
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
    },
    console,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(clientCode, sandbox);
  assert.ok(loadedEntry, "client.js 应调用 window.__ModuleLoader__.load");
  assert.equal(loadedEntry.id, "dsh-prompt-injector");

  const fakeReact = {
    createElement: (...args) => ({ args }),
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
  };

  const mod = loadedEntry.factory((id) => {
    if (id === "react") return fakeReact;
    throw new Error(`Unexpected require: ${id}`);
  });

  assert.equal(mod.name, "prompt-injector");
  assert.deepEqual([...mod.inject], ["slots", "locale"]);

  const registeredSlots = [];
  const registeredDicts = [];
  const mockClientCtx = {
    effect(fn) {
      fn();
    },
    locale: {
      register(ns, dicts) {
        registeredDicts.push({ ns, langs: Object.keys(dicts) });
      },
      bind: () => (k) => k,
    },
    slots: {
      inject(slotName, cb) {
        cb();
      },
      register(meta, Component) {
        registeredSlots.push({ meta, Component });
      },
    },
  };

  mod.apply(mockClientCtx);
  assert.equal(registeredDicts.length, 1);
  assert.deepEqual(registeredDicts[0].langs, ["zh", "en"]);
  assert.deepEqual(
    registeredSlots.map((s) => s.meta.name),
    ["settings.section", "settings.section.icon"],
  );
  assert.equal(registeredSlots[0].meta.id, "prompt-injector");
});

test("0.3.x 适配：assembly.systemUpdates() 穿透 complete:true 与诊断一致性", async () => {
  const tmp = makeTempDir();
  try {
    const store = createPromptStore({ dataDir: tmp });
    const ctx = createMockCordisContext();

    // 模拟 0.3.x 的 systemPrompt.assemble()：返回锁定了 renderedSections 的 systemUpdates(retry)
    const origMockAssemble = ctx.systemPrompt.assemble;
    ctx.systemPrompt.assemble = async function (context = {}) {
      const base = await origMockAssemble.call(this, context);
      const captured = base.sections.map((s) => ({ ...s }));
      return {
        ...base,
        systemUpdates() {
          const content = captured.map((s) => ({ type: "text", text: s.text }));
          const sectionsMeta = captured.map((s, idx) => ({
            name: s.name,
            order: s.order ?? 0,
            state: "active",
            contentIndex: idx,
          }));
          return [
            {
              message: {
                role: "system",
                content,
                source: { kind: "system-prompt", sections: sectionsMeta },
              },
              intent: { surfaceOp: "append" },
            },
          ];
        },
      };
    };

    const handle = installPromptInjector(ctx, store);
    await store.savePrompt("0.3.0 主提示词注入验证");
    await store.saveSettings({
      enabled: true,
      order: -500,
      postOrder: 10500,
      postPrompt: "0.3.0 后置约束",
      penetrateComplete: true,
    });

    const disposeExclusive = ctx.systemPrompt.section({
      name: "exclusive:persona",
      order: 10,
      complete: true,
      text: "Exclusive persona only.",
    });

    // 1. 开启 penetrateComplete：systemUpdates() 应同时产出主提示词（头部）、独占段与后置约束（尾部）
    const assembled = await ctx.systemPrompt.assemble({ session: {} });
    const updates = assembled.systemUpdates(false);
    assert.equal(updates.length, 1);
    const texts = updates[0].message.content.map((b) => b.text);
    assert.equal(texts[0], "0.3.0 主提示词注入验证");
    assert.equal(texts[1], "Exclusive persona only.");
    assert.equal(texts[2], "0.3.0 后置约束");
    assert.deepEqual(
      updates[0].message.source.sections.map((s) => ({ name: s.name, idx: s.contentIndex })),
      [
        { name: MAIN_SECTION_NAME, idx: 0 },
        { name: "exclusive:persona", idx: 1 },
        { name: POST_SECTION_NAME, idx: 2 },
      ],
    );

    // 2. 关闭 penetrateComplete：不应穿透，且诊断面板也不应误报已注入
    await store.saveSettings({ penetrateComplete: false });
    const noPenetrate = await ctx.systemPrompt.assemble({ session: {} });
    const updatesOff = noPenetrate.systemUpdates(false);
    assert.deepEqual(
      updatesOff[0].message.content.map((b) => b.text),
      ["Exclusive persona only."],
    );
    const diag = handle.getLastDiagnostic();
    assert.equal(diag.sections.some((s) => s.injectedByPlugin), false, "未穿透时诊断面板不应误报");

    disposeExclusive();
    ctx.disposeAll();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("0.3.x 适配：Desktop dsh-app://app/ 协议优先走相对路径并附带 credentials 与会话 Token", async () => {
  const clientCode = fs.readFileSync(path.join(ROOT, "lib", "client.js"), "utf8");
  let loadedEntry = null;
  const fetchCalls = [];

  const sandbox = {
    window: {
      location: { protocol: "dsh-app:", origin: "dsh-app://app" },
      __DSH_TRANSPORT__: { ownsHost: true, streamBaseUrl: "http://127.0.0.1:59461" },
      [TOKEN_GLOBAL_NAME]: "abc123token",
      __ModuleLoader__: {
        load(entry) {
          loadedEntry = entry;
        },
      },
    },
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => JSON.stringify({ ok: true, settings: { enabled: true }, effective: {} }),
      };
    },
    URL,
    AbortController,
    console,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(clientCode, sandbox);

  // 用最小化 React 桩触发 SettingsRoot 的 useEffect(loadStatus)
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (v) => [typeof v === "function" ? v() : v, () => {}],
    useEffect: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
  };
  const mod = loadedEntry.factory(() => fakeReact);
  let SettingsRootComp = null;
  mod.apply({
    effect: (fn) => fn(),
    locale: { register: () => {}, bind: () => (k) => k },
    slots: {
      inject: (_n, cb) => cb(),
      register: (meta, Comp) => {
        if (meta.name === "settings.section") SettingsRootComp = Comp;
      },
    },
  });

  assert.ok(SettingsRootComp, "应注册 SettingsRoot 组件");
  SettingsRootComp();
  // 等待异步 fetch 执行完成
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(fetchCalls.length >= 1, "应发起状态请求");
  assert.equal(fetchCalls[0].url, "/prompt-injector/status", "dsh-app:// 下必须优先请求相对路径以走主进程 Cookie 代理");
  assert.equal(fetchCalls[0].init.credentials, "same-origin");
  assert.equal(fetchCalls[0].init.headers[TOKEN_HEADER], "abc123token");
});
