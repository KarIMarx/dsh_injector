/**
 * 纯运行时 System Prompt 注入引擎（适配 DeepSeek Harness 0.2.x）
 *
 * 采用三层可逆机制：
 * 1. ctx.systemPrompt.section() 动态段注册（热更新，每次 assemble 实时读取）
 * 2. system-prompt/assemble waterfall 拦截（支持可选移除 harness:identity、动态调整段顺序）
 * 3. 可逆包装 ctx.systemPrompt.assemble()（开启 penetrateComplete 时穿透 complete:true 独占段）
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
  //    注意 DSH 的 assemble() 在 waterfall 之前已完成排序，并去掉了 section 上的 order 属性。
  //    因此当用户选择头部（order < 0）时放到最前，尾部（order >= 10000）时放到最后，
  //    中段则保留相对位置（在原有非插件段之后或交错插入）。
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
      const finalAssembly = transformAssembly(assembled, resolved, { postCompletePass: true });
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
