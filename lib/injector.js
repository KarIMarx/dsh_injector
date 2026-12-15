/**
 * 纯运行时 System Prompt 注入引擎（兼容 DeepSeek Harness 0.2.x 与 0.3.x）
 *
 * 采用三层可逆机制：
 * 1. ctx.systemPrompt.section() 动态段注册（热更新，每次 assemble 实时读取）
 * 2. system-prompt/assemble waterfall 拦截（支持可选移除 harness:identity、动态调整段顺序）
 * 3. 可逆包装 ctx.systemPrompt.assemble()（开启 penetrateComplete 时穿透 complete:true 独占段，
 *    同时兼容 0.2.x 读取 sections 与 0.3.x 消费 assembly.systemUpdates(retry) 两种提交模型）
 */

export const MAIN_SECTION_NAME = "prompt-injector:main";
export const POST_SECTION_NAME = "prompt-injector:post";

const HARNESS_IDENTITY_SECTION = "harness:identity";

/**
 * 在已组装的 PromptPresentation / PromptAssembly 上执行清洗、顺序校正与穿透补齐
 */
export function transformAssembly(assembled, resolved, options = {}) {
  if (!assembled || !Array.isArray(assembled.sections)) return assembled;

  const { settings, text: mainText, postText } = resolved;
  const isPostCompletePass = options.postCompletePass === true;

  // 插件关闭时仅移除本插件空段，不干预其他段
  if (!settings.enabled) {
    const cleaned = assembled.sections.filter(
      (s) => s && s.name !== MAIN_SECTION_NAME && s.name !== POST_SECTION_NAME,
    );
    return { ...assembled, sections: cleaned };
  }

  // 1. 过滤掉不需要的段（如可选去除 harness:identity）与旧的本插件段
  const others = [];
  for (const section of assembled.sections) {
    if (!section) continue;
    if (section.name === MAIN_SECTION_NAME || section.name === POST_SECTION_NAME) continue;
    if (settings.stripDefaultIdentity && section.name === HARNESS_IDENTITY_SECTION) continue;
    others.push({ ...section });
  }

  // 如果处于 post-complete 阶段（即 assemble 原方法已返回）且未开启穿透，直接返回
  if (isPostCompletePass && !settings.penetrateComplete) {
    return assembled;
  }

  // 若在 post-complete 阶段且原文里已经完整包含本插件段，说明未被 complete:true 覆盖，无需重排
  if (isPostCompletePass) {
    const hasMain =
      !mainText ||
      assembled.sections.some(
        (s) => s && s.name === MAIN_SECTION_NAME && String(s.text || "").includes(mainText),
      );
    const hasPost =
      !postText ||
      assembled.sections.some(
        (s) => s && s.name === POST_SECTION_NAME && String(s.text || "").includes(postText),
      );
    if (hasMain && hasPost && !settings.stripDefaultIdentity) {
      return assembled;
    }
  }

  // 2. 构造本插件要插入的段（保留 interpolate: false，避免用户提示词里恰好出现 {{...}} 触发模板插值报错）
  const injected = [];
  if (mainText) {
    injected.push({
      name: MAIN_SECTION_NAME,
      text: mainText,
      order: settings.order,
      interpolate: false,
    });
  }
  if (postText) {
    injected.push({
      name: POST_SECTION_NAME,
      text: postText,
      order: settings.postOrder,
      interpolate: false,
    });
  }

  // 3. 按期望位置合并：
  //    在 0.3.x 中 assemble() 会保留每个 section 的 order 并在 waterfall 后按 order 排序；
  //    在 0.2.x 中 waterfall 后不再按 order 排序。因此这里同时兼顾数组位置与 order 字段。
  let nextSections;
  if (injected.length === 0) {
    nextSections = others;
  } else {
    const head = injected.filter((s) => s.order < 0).sort((a, b) => a.order - b.order);
    const tail = injected.filter((s) => s.order >= 0).sort((a, b) => a.order - b.order);
    nextSections = [...head, ...others, ...tail];
  }

  return {
    ...assembled,
    sections: nextSections,
  };
}

/** 将 AssembledSection 列表转换为 DSH 0.3.x systemUpdates 所需的 RenderedSection 格式 */
function toRenderedSections(sections) {
  const seen = new Set();
  const out = [];
  for (const s of sections) {
    if (!s || typeof s.name !== "string" || s.name.length === 0 || seen.has(s.name)) continue;
    seen.add(s.name);
    const text = typeof s.text === "string" ? s.text.trim() : "";
    const order = Number.isFinite(s.order) ? s.order : 0;
    if (s.retire) {
      out.push({
        kind: "retired",
        name: s.name,
        order,
        notice: text,
        complete: s.complete === true,
      });
    } else {
      out.push({
        kind: "active",
        name: s.name,
        order,
        text,
        replacement: typeof s.replacement === "string" ? s.replacement.trim() : undefined,
        complete: s.complete === true,
      });
    }
  }
  return out;
}

/**
 * 兜底修补 0.3.x systemUpdates() 产出的消息列表（当宿主方法不可直接重算时使用）
 */
function patchSystemUpdateMessages(updates, finalSections) {
  if (!Array.isArray(updates) || updates.length === 0) return updates;
  const mine = finalSections.filter(
    (s) =>
      s &&
      (s.name === MAIN_SECTION_NAME || s.name === POST_SECTION_NAME) &&
      typeof s.text === "string" &&
      s.text.trim().length > 0,
  );
  if (mine.length === 0) return updates;

  // 找到最后一条非空 system/message，将缺失的本插件段安全合并进 content 与 source.sections
  const targetIdx = updates.findLastIndex(
    (u) => u && u.message && Array.isArray(u.message.content) && u.message.content.length > 0,
  );
  if (targetIdx < 0) return updates;

  const target = updates[targetIdx];
  const existingSections = Array.isArray(target.message.source?.sections)
    ? target.message.source.sections
    : [];
  const missing = mine.filter(
    (s) =>
      !existingSections.some((e) => e && e.name === s.name) &&
      !target.message.content.some((b) => b && b.type === "text" && String(b.text || "").includes(s.text.trim())),
  );
  if (missing.length === 0) return updates;

  const head = missing.filter((s) => (Number.isFinite(s.order) ? s.order : 0) < 0);
  const tail = missing.filter((s) => (Number.isFinite(s.order) ? s.order : 0) >= 0);

  const nextContent = [];
  const nextSections = [];

  for (const s of head) {
    const idx = nextContent.length;
    nextContent.push({ type: "text", text: s.text.trim() });
    nextSections.push({ name: s.name, order: s.order, state: "active", contentIndex: idx });
  }

  const offset = nextContent.length;
  for (const block of target.message.content) {
    nextContent.push(block);
  }
  for (const sec of existingSections) {
    if (!sec) continue;
    const shifted = { ...sec };
    if (typeof shifted.contentIndex === "number") shifted.contentIndex += offset;
    if (Array.isArray(shifted.noticeIndex)) {
      shifted.noticeIndex = shifted.noticeIndex.map((i) => (typeof i === "number" ? i + offset : i));
    }
    nextSections.push(shifted);
  }

  for (const s of tail) {
    const idx = nextContent.length;
    nextContent.push({ type: "text", text: s.text.trim() });
    nextSections.push({ name: s.name, order: s.order, state: "active", contentIndex: idx });
  }

  const nextUpdate = {
    ...target,
    message: {
      ...target.message,
      content: nextContent,
      source:
        target.message.source && typeof target.message.source === "object"
          ? { ...target.message.source, sections: nextSections }
          : target.message.source,
    },
  };
  const cloned = updates.slice();
  cloned[targetIdx] = nextUpdate;
  return cloned;
}

/**
 * 为 0.3.x 穿透后的 assembly 同步重写 systemUpdates(retry)
 */
function attachPenetratedSystemUpdates(promptService, assembleArgs, assembled, finalAssembly) {
  if (typeof assembled?.systemUpdates !== "function") return finalAssembly;
  // 若 sections 未被 postCompletePass 改动（未命中 complete:true 覆盖），沿用原生 systemUpdates
  if (finalAssembly === assembled || finalAssembly.sections === assembled.sections) {
    return finalAssembly;
  }

  const context = assembleArgs && typeof assembleArgs[0] === "object" ? assembleArgs[0] : undefined;
  const session = context?.session;
  const renderedSections = toRenderedSections(finalAssembly.sections);
  const origSystemUpdates = assembled.systemUpdates;

  return {
    ...finalAssembly,
    systemUpdates: (retry) => {
      // 优先复用 0.3.x SystemPrompt 原生增量入账引擎，确保与 Session projection 状态完全一致
      if (session !== undefined && typeof promptService.systemUpdates === "function") {
        try {
          return promptService.systemUpdates(session, renderedSections, Boolean(retry));
        } catch {
          // 宿主内部实现变动时安全降级到消息合并兜底
        }
      }
      return patchSystemUpdateMessages(origSystemUpdates(retry), finalAssembly.sections);
    },
  };
}

/** 构造供 UI 诊断面板展示的分段快照（不暴露敏感上下文，只记录结构与体积） */
export function buildAssemblyDiagnostic(assembled, resolved) {
  const sections = Array.isArray(assembled?.sections) ? assembled.sections : [];
  let totalChars = 0;
  const rows = sections.map((s, idx) => {
    const text = typeof s?.text === "string" ? s.text : "";
    totalChars += text.length;
    const isMine = s?.name === MAIN_SECTION_NAME || s?.name === POST_SECTION_NAME;
    return {
      index: idx,
      name: String(s?.name || "(anonymous)"),
      chars: text.length,
      injectedByPlugin: isMine,
      preview: text.slice(0, 120),
    };
  });
  return {
    capturedAt: new Date().toISOString(),
    enabled: resolved.settings.enabled,
    source: resolved.source,
    usedRuleId: resolved.usedRuleId,
    sectionCount: rows.length,
    totalChars,
    sections: rows,
  };
}

/**
 * 安装提示词注入引擎到 Cordis Context，返回诊断查询句柄。
 * 所有副作用均挂在 ctx.effect() 上，卸载或 HMR 时自动撤销，无残留。
 */
export function installPromptInjector(ctx, store, options = {}) {
  const log = (...args) => {
    if (options.verbose) {
      try {
        console.log("[prompt-injector]", ...args);
      } catch {
        // 忽略日志输出异常
      }
    }
  };

  let lastDiagnostic = null;

  const registerEffect = (fn, label) => {
    if (typeof ctx.effect === "function") {
      ctx.effect(fn, label);
    } else {
      fn();
    }
  };

  // 第 1 层：注册动态 section（常规场景下按 DSH 原生 SECTION_ORDERS 精确排序）
  registerEffect(() => {
    const initial = store.readSettingsSync();
    const disposers = [];

    const mainDispose = ctx.systemPrompt.section({
      name: MAIN_SECTION_NAME,
      order: initial.order,
      interpolate: false,
      text: () => {
        const resolved = store.resolveEffectivePromptSync();
        return resolved.settings.enabled ? resolved.text : "";
      },
    });
    if (typeof mainDispose === "function") disposers.push(mainDispose);

    const postDispose = ctx.systemPrompt.section({
      name: POST_SECTION_NAME,
      order: initial.postOrder,
      interpolate: false,
      text: () => {
        const resolved = store.resolveEffectivePromptSync();
        return resolved.settings.enabled ? resolved.postText : "";
      },
    });
    if (typeof postDispose === "function") disposers.push(postDispose);

    return () => {
      for (let i = disposers.length - 1; i >= 0; i -= 1) {
        try {
          disposers[i]();
        } catch {
          // 忽略卸载异常
        }
      }
    };
  }, "prompt-injector: sections");

  // 第 2 层：监听 system-prompt/assemble waterfall（处理热修改 order、去除默认身份段等）
  registerEffect(() => {
    if (typeof ctx.on !== "function") return () => {};
    const hook = async (assembly, _context, next) => {
      const assembled = typeof next === "function" ? await next() : assembly;
      const resolved = store.resolveEffectivePromptSync();
      const updated = transformAssembly(assembled, resolved, { postCompletePass: false });
      lastDiagnostic = buildAssemblyDiagnostic(updated, resolved);
      log("waterfall assemble:", lastDiagnostic.sectionCount, "sections,", lastDiagnostic.totalChars, "chars");
      return updated;
    };
    const off = ctx.on("system-prompt/assemble", hook, { global: true, prepend: true });
    return () => {
      if (typeof off === "function") off();
    };
  }, "prompt-injector: assemble waterfall");

  // 第 3 层：可逆包装 ctx.systemPrompt.assemble()（穿透 preset 的 complete: true 独占段）
  registerEffect(() => {
    const promptService = ctx.systemPrompt;
    if (!promptService || typeof promptService.assemble !== "function") return () => {};

    const originalAssemble = promptService.assemble;
    const wrappedAssemble = async function (...args) {
      const assembled = await originalAssemble.apply(this, args);
      const resolved = store.resolveEffectivePromptSync();
      const transformed = transformAssembly(assembled, resolved, { postCompletePass: true });
      const finalAssembly = attachPenetratedSystemUpdates(promptService, args, assembled, transformed);
      lastDiagnostic = buildAssemblyDiagnostic(finalAssembly, resolved);
      return finalAssembly;
    };

    try {
      promptService.assemble = wrappedAssemble;
    } catch {
      // 如果宿主未来冻结了实例方法，优雅降级为仅靠第 1 + 2 层
      return () => {};
    }

    return () => {
      if (promptService.assemble === wrappedAssemble) {
        promptService.assemble = originalAssemble;
      }
    };
  }, "prompt-injector: assemble wrapper");

  return {
    getLastDiagnostic() {
      return lastDiagnostic;
    },
  };
}
