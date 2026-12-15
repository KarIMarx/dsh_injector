/**
 * dsh-prompt-injector — 浏览器侧 Cordis UI 插件（适配 DeepSeek Harness 0.2.x）
 *
 * 100% 继承 DSH 原生 Design Platform CSS Token（--dsw-alias-*），无缝融入深色/浅色主题：
 * - 无额外外层大底盒，直接落在原生设置页滚动列上
 * - 采用原生 0.5px 细分割线、冷中性卡片材质、高对比主按钮与胶囊 Toggle 开关
 * - API 请求自动携带 Host 经 index-inject 下发的一次性会话 Token，兼顾 Electron Desktop 与 Web
 */
window.__ModuleLoader__.load({
  id: "dsh-prompt-injector",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const h = react.createElement;
    const { useState, useEffect, useCallback, useRef } = react;

    const PLUGIN_ID = "dsh-prompt-injector";
    const SECTION_ID = "prompt-injector";
    const NS = "settings.prompt-injector";
    const CSS_ID = PLUGIN_ID + "/ui.css";
    const TOKEN_HEADER = "x-prompt-injector-token";
    const TOKEN_GLOBAL_NAME = "__DSH_PROMPT_INJECTOR_TOKEN__";

    const name = "prompt-injector";
    const inject = ["slots", "locale"];

    /* ============================================================
     * 1. 国际化字典（zh / en）
     * ========================================================== */
    const zh = {
      nav: "提示词注入",
      "title.main": "提示词注入",
      "subtitle.main": "纯运行时 System Prompt 注入与规则集管理，保存即热生效，不修改官方安装文件。",
      "title.rules": "规则集库",
      "title.diag": "最近一次装配诊断",
      "status.on": "已启用",
      "status.off": "已暂停",
      "btn.refresh": "刷新",
      "btn.save": "保存",
      "btn.clear": "清空",
      "btn.preview": "预览注入",
      "btn.close": "关闭",
      "btn.create": "新建",
      "btn.use": "启用",
      "btn.stop": "停用",
      "btn.inUse": "生效中",
      "btn.delete": "删除",
      "btn.saveRule": "保存规则",
      "btn.savePost": "保存后置",
      "metric.source": "当前生效来源",
      "metric.size": "有效注入体积",
      "metric.position": "位置与穿透",
      "source.prompt": "主提示词",
      "source.rule": "规则集",
      "source.combined": "合并注入",
      "source.none": "未配置",
      "opt.enableTitle": "启用提示词注入",
      "opt.enableDesc": "关闭后所有对话不再注入本插件的提示词段",
      "mode.label": "注入模式",
      "mode.desc": "控制主提示词与激活规则集之间的优先级或合并方式",
      "mode.fallback": "主提示词优先（空时回退规则集）",
      "mode.combine": "合并模式（主提示词 + 激活规则集）",
      "mode.rule-only": "仅使用当前激活的规则集",
      "pos.label": "插入顺序（order）",
      "pos.desc": "决定注入内容在 System Prompt 中的相对位置，越小越靠前",
      "pos.head": "头部 (-500)",
      "pos.mid": "中段 (5000)",
      "pos.tail": "尾部 (10500)",
      "pos.custom": "自定义",
      "opt.penetrate": "穿透 complete:true 独占段",
      "opt.penetrateDesc": "当某个 Agent Preset 声明独占提示词时，自动补回本插件的注入段",
      "opt.stripId": "移除默认身份段（harness:identity）",
      "opt.stripIdDesc": "可选过滤官方默认的身份介绍前缀段",
      "prompt.title": "主提示词",
      "prompt.placeholder": "输入要注入到 System Prompt 的自定义指令（支持 Markdown，保存后下一次对话立即生效，无需重启）...",
      "prompt.hint": "提示：提示词内的 {{变量}} 字面量会原样保留，不会触发模板插值报错。",
      "post.title": "后置提示词（可选）",
      "post.placeholder": "追加在更靠后位置（postOrder）的补充提示词，例如输出格式或收尾约束...",
      "rules.hint": "维护多套可复用的 Markdown 规则集并随时一键切换，存放在 ~/.dsh/prompt-injector/rules/。",
      "rules.empty": "暂无规则集，可在下方输入 ID 快捷新建。",
      "rules.pick": "点击上方任意规则即可编辑正文，或在列表中一键启用。",
      "rules.ph.id": "规则 ID（如 code-style）",
      "rules.ph.name": "显示名称",
      "rules.ph.desc": "简短说明（可选）",
      "rules.ph.body": "在此编写该规则集的 Markdown 提示词正文...",
      "rules.needId": "请输入合法的规则 ID（字母/数字开头，仅允许字母、数字、._-）",
      "rules.confirmDelete": "确定要删除规则「{id}」吗？",
      "diag.hint": "每次发起对话触发 ctx.systemPrompt.assemble() 后自动记录全部分段结构，便于核验注入结果。",
      "diag.empty": "尚未捕获到装配记录。发送一条对话消息后点击「刷新」即可查看各段详情。",
      "diag.col.order": "#",
      "diag.col.name": "Section 名称",
      "diag.col.chars": "字符数",
      "diag.col.tag": "来源",
      "diag.tag.mine": "本插件",
      "diag.tag.host": "宿主/Preset",
      "preview.title": "当前注入片段预览",
      "preview.empty": "当前没有将被注入的内容（插件已暂停，或主提示词/激活规则集/后置提示词均为空）。",
      "ok.saved": "已保存并热生效",
      "ok.done": "已完成",
      "err.prefix": "请求失败：",
      "unit.chars": "{chars} 字符 · 约 {tokens} tokens",
    };

    const en = {
      nav: "Prompt Injector",
      "title.main": "Prompt Injector",
      "subtitle.main": "Pure runtime system prompt injection & rule presets. Hot-reloaded without modifying app.asar.",
      "title.rules": "Rule Presets",
      "title.diag": "Last Assembly Inspector",
      "status.on": "Active",
      "status.off": "Paused",
      "btn.refresh": "Refresh",
      "btn.save": "Save",
      "btn.clear": "Clear",
      "btn.preview": "Preview",
      "btn.close": "Close",
      "btn.create": "Create",
      "btn.use": "Activate",
      "btn.stop": "Deactivate",
      "btn.inUse": "Active",
      "btn.delete": "Delete",
      "btn.saveRule": "Save Rule",
      "btn.savePost": "Save Post-Prompt",
      "metric.source": "Effective Source",
      "metric.size": "Injected Size",
      "metric.position": "Order & Penetration",
      "source.prompt": "Direct Prompt",
      "source.rule": "Rule Preset",
      "source.combined": "Combined",
      "source.none": "Empty",
      "opt.enableTitle": "Enable Prompt Injection",
      "opt.enableDesc": "Disable to pause all prompt sections injected by this plugin",
      "mode.label": "Injection Mode",
      "mode.desc": "Choose priority or merge behavior between direct prompt and active rule",
      "mode.fallback": "Direct prompt first (fallback to active rule)",
      "mode.combine": "Combine direct prompt + active rule",
      "mode.rule-only": "Active rule only",
      "pos.label": "Section Order",
      "pos.desc": "Controls placement inside assembled system prompt (smaller runs earlier)",
      "pos.head": "Head (-500)",
      "pos.mid": "Middle (5000)",
      "pos.tail": "Tail (10500)",
      "pos.custom": "Custom",
      "opt.penetrate": "Penetrate complete:true sections",
      "opt.penetrateDesc": "Preserve injected sections even when an agent preset sets complete:true",
      "opt.stripId": "Remove default harness:identity",
      "opt.stripIdDesc": "Optionally strip the built-in harness identity section",
      "prompt.title": "Main Prompt",
      "prompt.placeholder": "Enter custom system prompt instructions (Markdown supported, takes effect immediately on next turn)...",
      "prompt.hint": "Literal {{vars}} inside your text are preserved safely without triggering interpolation errors.",
      "post.title": "Post Prompt (Optional)",
      "post.placeholder": "Additional trailing instructions appended at postOrder...",
      "rules.hint": "Manage reusable Markdown rule presets stored under ~/.dsh/prompt-injector/rules/.",
      "rules.empty": "No rule presets yet. Create one below.",
      "rules.pick": "Select any rule above to edit its content, or activate it directly.",
      "rules.ph.id": "Rule ID (e.g. code-style)",
      "rules.ph.name": "Display name",
      "rules.ph.desc": "Short description (optional)",
      "rules.ph.body": "Write Markdown prompt content for this rule...",
      "rules.needId": "Please enter a valid rule ID (alphanumeric start, letters/digits/._-)",
      "rules.confirmDelete": "Delete rule \"{id}\"?",
      "diag.hint": "Captures the live section list from the most recent ctx.systemPrompt.assemble() call.",
      "diag.empty": "No assembly captured yet. Send a message and click Refresh.",
      "diag.col.order": "#",
      "diag.col.name": "Section",
      "diag.col.chars": "Chars",
      "diag.col.tag": "Origin",
      "diag.tag.mine": "Injected",
      "diag.tag.host": "Host/Preset",
      "preview.title": "Injected Prompt Preview",
      "preview.empty": "Nothing will be injected right now (paused or all sources empty).",
      "ok.saved": "Saved & active immediately",
      "ok.done": "Done",
      "err.prefix": "Request failed: ",
      "unit.chars": "{chars} chars · ~{tokens} tokens",
    };

    let activeTranslate = (key, params) => formatFallback(zh[key] || key, params);

    function formatFallback(template, params) {
      if (!params || typeof template !== "string") return template;
      return template.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : ""));
    }

    function tr(key, params) {
      try {
        const res = activeTranslate(key, params);
        if (typeof res === "string" && res !== key) {
          return formatFallback(res, params);
        }
      } catch {
        // 回退本地字典
      }
      return formatFallback(zh[key] || key, params);
    }

    /* ============================================================
     * 2. 原生融入样式表（全部引用 DSH --dsw-alias-* 官方令牌）
     * ========================================================== */
    const CSS = `
.dshpi-root {
  --pi-fg: var(--dsw-alias-label-primary, #e8eaef);
  --pi-fg-2: var(--dsw-alias-label-secondary, #a8aeb9);
  --pi-fg-3: var(--dsw-alias-label-tertiary, #7d8594);
  --pi-surface: var(--dsw-alias-bg-module-platform, rgba(127, 136, 154, 0.08));
  --pi-surface-2: var(--dsw-alias-bg-layer-2, rgba(127, 136, 154, 0.12));
  --pi-surface-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 136, 154, 0.12));
  --pi-surface-active: var(--dsw-alias-interactive-bg-active, rgba(127, 136, 154, 0.18));
  --pi-border: var(--dsw-alias-border-l2, rgba(127, 136, 154, 0.18));
  --pi-border-strong: var(--dsw-alias-border-l3, rgba(127, 136, 154, 0.28));
  --pi-border-selected: var(--dsw-alias-border-selected, rgba(127, 136, 154, 0.45));
  --pi-btn-primary-bg: var(--dsw-alias-button-primary-fill, #e8eaef);
  --pi-btn-primary-fg: var(--dsw-alias-label-primary-foreground, #15171c);
  --pi-accent: var(--dsw-alias-brand-primary-new-colorprimary-new-color, #4176e6);
  --pi-accent-soft: color-mix(in srgb, var(--pi-accent) 14%, transparent);
  --pi-ok: #3fb97a;
  --pi-bad: #e56b6f;
  --pi-radius-sm: var(--dsw-radius-sm, 6px);
  --pi-radius-md: var(--dsw-radius-md, 8px);
  --pi-radius-lg: var(--dsw-radius-xl, 12px);
  --pi-mono: var(--dsw-font-mono, ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, monospace);

  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 4px 0 24px;
  background: transparent;
  color: var(--pi-fg);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.5;
  text-align: left;
  box-sizing: border-box;
}
.dshpi-root * { box-sizing: border-box; }

.dshpi-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 14px;
  border-bottom: 0.5px solid var(--pi-border);
}
.dshpi-header-title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
  color: var(--pi-fg);
  display: flex;
  align-items: center;
  gap: 8px;
}
.dshpi-header-sub {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--pi-fg-3);
}
.dshpi-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 4px;
}
.dshpi-section + .dshpi-section {
  padding-top: 18px;
  border-top: 0.5px solid var(--pi-border);
}
.dshpi-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.dshpi-section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  color: var(--pi-fg);
}

.dshpi-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.dshpi-metric {
  border: 0.5px solid var(--pi-border);
  background: var(--pi-surface);
  border-radius: var(--pi-radius-lg);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.dshpi-metric-label {
  font-size: 11.5px;
  color: var(--pi-fg-3);
}
.dshpi-metric-val {
  font-size: 15px;
  font-weight: 500;
  color: var(--pi-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshpi-metric-sub {
  font-family: var(--pi-mono);
  font-size: 11px;
  color: var(--pi-fg-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshpi-rows {
  display: flex;
  flex-direction: column;
  border: 0.5px solid var(--pi-border);
  border-radius: var(--pi-radius-lg);
  background: var(--pi-surface);
  padding: 0 14px;
}
.dshpi-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 0;
  border-bottom: 0.5px solid var(--pi-border);
}
.dshpi-setting-row:last-child { border-bottom: 0; }
.dshpi-setting-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.dshpi-setting-title {
  font-size: 13.5px;
  font-weight: 400;
  color: var(--pi-fg);
}
.dshpi-setting-desc {
  font-size: 12px;
  color: var(--pi-fg-3);
  line-height: 1.45;
}
.dshpi-setting-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* 原生感胶囊 Toggle 开关 */
.dshpi-toggle {
  position: relative;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  border: 0.5px solid var(--pi-border-strong);
  background: var(--pi-surface-active);
  cursor: pointer;
  padding: 0;
  transition: background 0.16s ease, border-color 0.16s ease;
  flex-shrink: 0;
}
.dshpi-toggle::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--pi-fg-2);
  transition: transform 0.16s ease, background 0.16s ease;
}
.dshpi-toggle.is-on {
  background: var(--pi-accent);
  border-color: var(--pi-accent);
}
.dshpi-toggle.is-on::after {
  transform: translateX(16px);
  background: #ffffff;
}
.dshpi-toggle:disabled { opacity: 0.5; cursor: not-allowed; }

.dshpi-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dshpi-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  line-height: 1.4;
  padding: 2px 8px;
  border-radius: 999px;
  border: 0.5px solid var(--pi-border);
  background: var(--pi-surface);
  color: var(--pi-fg-2);
  white-space: nowrap;
}
.dshpi-pill::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.dshpi-pill.is-ok {
  color: var(--pi-ok);
  background: color-mix(in srgb, var(--pi-ok) 12%, transparent);
  border-color: color-mix(in srgb, var(--pi-ok) 32%, transparent);
}
.dshpi-pill.is-accent {
  color: var(--pi-accent);
  background: var(--pi-accent-soft);
  border-color: color-mix(in srgb, var(--pi-accent) 32%, transparent);
}
.dshpi-pill.is-miss { color: var(--pi-fg-3); }

.dshpi-btn {
  appearance: none;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--pi-radius-md);
  border: 0.5px solid var(--pi-border-strong);
  background: transparent;
  color: var(--pi-fg);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}
.dshpi-btn:hover:not(:disabled) {
  background: var(--pi-surface-hover);
}
.dshpi-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.dshpi-btn-primary {
  background: var(--pi-btn-primary-bg);
  color: var(--pi-btn-primary-fg);
  border-color: transparent;
}
.dshpi-btn-primary:hover:not(:disabled) {
  opacity: 0.88;
  background: var(--pi-btn-primary-bg);
}
.dshpi-btn-danger {
  color: var(--pi-bad);
  border-color: color-mix(in srgb, var(--pi-bad) 36%, var(--pi-border));
}
.dshpi-btn-danger:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(229, 107, 111, 0.12));
}
.dshpi-btn-tiny {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  border-radius: var(--pi-radius-sm);
}

.dshpi-field,
.dshpi-area {
  width: 100%;
  font: inherit;
  font-size: 13px;
  color: var(--pi-fg);
  background: var(--pi-surface);
  border: 0.5px solid var(--pi-border-strong);
  border-radius: var(--pi-radius-md);
  padding: 6px 10px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.dshpi-field {
  width: auto;
  height: 30px;
  min-width: 110px;
}
.dshpi-field option {
  background: var(--dsw-alias-bg-layer-2, #23252a);
  color: var(--pi-fg);
}
.dshpi-field-num { width: 82px; min-width: 82px; font-family: var(--pi-mono); }
.dshpi-area {
  font-family: var(--pi-mono);
  font-size: 12.5px;
  line-height: 1.6;
  min-height: 180px;
  padding: 10px 12px;
  resize: vertical;
}
.dshpi-area-sm { min-height: 92px; }
.dshpi-field:focus,
.dshpi-area:focus {
  outline: none;
  border-color: var(--pi-accent);
  box-shadow: 0 0 0 2px var(--pi-accent-soft);
}
.dshpi-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--pi-fg-3);
}
.dshpi-notice { font-size: 12px; line-height: 1.4; }
.dshpi-notice.is-ok { color: var(--pi-ok); }
.dshpi-notice.is-bad { color: var(--pi-bad); }
.dshpi-err-bar {
  padding: 8px 12px;
  border-radius: var(--pi-radius-md);
  border: 0.5px solid color-mix(in srgb, var(--pi-bad) 38%, transparent);
  background: color-mix(in srgb, var(--pi-bad) 10%, transparent);
  color: var(--pi-bad);
  font-size: 12px;
}

.dshpi-split { display: flex; flex-direction: column; gap: 10px; }
.dshpi-rulelist {
  display: flex;
  flex-direction: column;
  border: 0.5px solid var(--pi-border);
  border-radius: var(--pi-radius-lg);
  background: var(--pi-surface);
  overflow: hidden;
}
.dshpi-rulebody { max-height: 220px; overflow: auto; }
.dshpi-ruleitem {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 14px;
  border: 0;
  border-bottom: 0.5px solid var(--pi-border);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dshpi-ruleitem:hover { background: var(--pi-surface-hover); }
.dshpi-ruleitem.is-edit { background: var(--pi-accent-soft); }
.dshpi-rule-main { flex: 1; min-width: 0; }
.dshpi-rule-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--pi-fg);
}
.dshpi-rule-meta {
  display: block;
  margin-top: 2px;
  font-family: var(--pi-mono);
  font-size: 11px;
  color: var(--pi-fg-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshpi-rule-ops { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.dshpi-create {
  padding: 10px 14px;
  border-top: 0.5px solid var(--pi-border);
  background: color-mix(in srgb, var(--pi-surface) 60%, transparent);
}
.dshpi-create-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.dshpi-create .dshpi-field { flex: 1; min-width: 110px; }

.dshpi-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 0.5px solid var(--pi-border);
  border-radius: var(--pi-radius-lg);
  background: var(--pi-surface);
  padding: 12px 14px;
}
.dshpi-editor-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--pi-fg-3);
  font-size: 12.5px;
  min-height: 76px;
}
.dshpi-empty { padding: 20px 12px; font-size: 12.5px; color: var(--pi-fg-3); text-align: center; margin: 0; }

.dshpi-collapse-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.dshpi-table-wrap {
  border: 0.5px solid var(--pi-border);
  border-radius: var(--pi-radius-lg);
  overflow: hidden;
  background: var(--pi-surface);
}
.dshpi-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.dshpi-table th {
  text-align: left;
  font-weight: 500;
  font-size: 11px;
  color: var(--pi-fg-3);
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--pi-border);
}
.dshpi-table td {
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--pi-border);
  vertical-align: top;
}
.dshpi-table tr:last-child td { border-bottom: 0; }
.dshpi-table tr.is-mine td { background: var(--pi-accent-soft); }
.dshpi-mono { font-family: var(--pi-mono); }

.dshpi-modal-bg {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--dsw-alias-bg-mask-3, rgba(0, 0, 0, 0.52));
}
.dshpi-modal {
  width: min(720px, 100%);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--dsw-alias-bg-layer-1, #202226);
  color: var(--pi-fg);
  border: 0.5px solid var(--pi-border-strong);
  border-radius: var(--pi-radius-lg);
  padding: 18px;
  box-shadow: var(--dsw-elevation-prominent, 0 18px 44px rgba(0, 0, 0, 0.36));
}
.dshpi-modal-body {
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dshpi-pre {
  margin: 0;
  padding: 12px;
  border-radius: var(--pi-radius-md);
  border: 0.5px solid var(--pi-border);
  background: var(--pi-surface);
  font: 12px/1.6 var(--pi-mono);
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--pi-fg);
}
@media (max-width: 640px) {
  .dshpi-metrics { grid-template-columns: 1fr; }
  .dshpi-setting-row { flex-direction: column; align-items: stretch; gap: 8px; }
  .dshpi-setting-ctrl { justify-content: flex-end; }
}
`;

    /* ============================================================
     * 3. 通信辅助（优先相对路径，失败时自动规范化回退 streamBaseUrl）
     * ========================================================== */
    function resolveFallbackOrigin() {
      try {
        const transport = typeof window !== "undefined" ? window.__DSH_TRANSPORT__ : null;
        if (transport && typeof transport.streamBaseUrl === "string" && transport.streamBaseUrl.trim()) {
          const parsed = new URL(transport.streamBaseUrl.trim());
          if (parsed.protocol === "ws:") parsed.protocol = "http:";
          else if (parsed.protocol === "wss:") parsed.protocol = "https:";
          return parsed.origin;
        }
      } catch {
        // 忽略非法 URL
      }
      return "";
    }

    function candidateUrls(pathName) {
      const urls = [];
      const fallback = resolveFallbackOrigin();
      const protocol =
        typeof window !== "undefined" && window.location ? String(window.location.protocol || "") : "";
      // DSH 0.3.x Desktop 使用 dsh-app://app/ 自定义协议代理相对路径并自动注入 hostCookie，
      // 必须与 http(s): 一样优先走相对路径，避免跨域直连被 webserver/authorize 拒为 403/401。
      const isHostedPage = /^(?:https?|dsh-app):$/i.test(protocol);

      if (isHostedPage) {
        urls.push(pathName);
        if (fallback && /^https?:$/i.test(protocol) && fallback !== window.location.origin) {
          urls.push(fallback + pathName);
        }
      } else {
        // 兼容旧版 file:// 等非托管页面：优先尝试 streamBaseUrl，再回退相对路径
        if (fallback) urls.push(fallback + pathName);
        urls.push(pathName);
      }
      return urls;
    }

    function readSessionToken() {
      try {
        const token = typeof window !== "undefined" ? window[TOKEN_GLOBAL_NAME] : "";
        return typeof token === "string" ? token : "";
      } catch {
        return "";
      }
    }

    async function fetchOnce(url, init) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const token = readSessionToken();
        const headers = Object.assign({}, (init && init.headers) || {});
        if (token) headers[TOKEN_HEADER] = token;
        const res = await fetch(
          url,
          Object.assign(
            { cache: "no-store", credentials: "same-origin", signal: ctrl.signal },
            init || {},
            { headers },
          ),
        );
        const text = await res.text();
        let data;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          throw new Error(res.status + " non-json");
        }
        if (!res.ok || (data && data.ok === false)) {
          const err = new Error((data && data.error) || res.status + " " + res.statusText);
          err.httpStatus = res.status;
          throw err;
        }
        return data;
      } finally {
        clearTimeout(timer);
      }
    }

    async function apiJson(pathName, init) {
      const urls = candidateUrls(pathName);
      let lastErr = null;
      for (let i = 0; i < urls.length; i += 1) {
        try {
          return await fetchOnce(urls[i], init);
        } catch (err) {
          lastErr = err;
          // 业务 HTTP 状态码（如 400/404/500）无需继续回退
          if (err && typeof err.httpStatus === "number") throw err;
        }
      }
      if (lastErr && lastErr.name === "AbortError") throw new Error("请求超时");
      throw lastErr || new Error("无法连接宿主服务");
    }

    function postJson(pathName, body) {
      return apiJson(pathName, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {}),
      });
    }

    function formatSize(bytes) {
      if (typeof bytes !== "number" || !isFinite(bytes) || bytes < 0) return "0 B";
      if (bytes < 1024) return bytes + " B";
      const kb = bytes / 1024;
      return (kb >= 100 ? Math.round(kb) : kb.toFixed(1)) + " KB";
    }

    function estimateTokens(text) {
      const s = String(text || "").trim();
      if (!s) return 0;
      let cjk = 0;
      for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3000 && c <= 0x303f)) cjk += 1;
      }
      return Math.max(1, Math.round(cjk / 1.5 + (s.length - cjk) / 4));
    }

    /* ============================================================
     * 4. 原子组件
     * ========================================================== */
    function Btn(props) {
      const { kind, tiny, children, className, type, ...rest } = props;
      const cls = [
        "dshpi-btn",
        kind ? "dshpi-btn-" + kind : "",
        tiny ? "dshpi-btn-tiny" : "",
        className || "",
      ]
        .filter(Boolean)
        .join(" ");
      return h("button", Object.assign({ type: type || "button", className: cls }, rest), children);
    }

    function Toggle({ checked, disabled, onChange, label }) {
      return h("button", {
        type: "button",
        role: "switch",
        "aria-checked": checked ? "true" : "false",
        "aria-label": label || "",
        disabled,
        className: "dshpi-toggle" + (checked ? " is-on" : ""),
        onClick: () => {
          if (!disabled && onChange) onChange(!checked);
        },
      });
    }

    function Notice({ notice }) {
      if (!notice || !notice.text) return null;
      return h(
        "span",
        { className: "dshpi-notice " + (notice.kind === "error" ? "is-bad" : "is-ok") },
        notice.text,
      );
    }

    function SectionIcon() {
      return h(
        "svg",
        {
          viewBox: "0 0 16 16",
          width: "16",
          height: "16",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "1.4",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": true,
        },
        h("path", { d: "M3 3.5h10M3 7.5h6.5M3 11.5h4.5" }),
        h("path", { d: "M12.2 8.2v5M9.7 10.7h5" }),
      );
    }

    /* ============================================================
     * 5. 主配置与提示词编辑区
     * ========================================================== */
    function PromptSection({ status, onReload }) {
      const [promptText, setPromptText] = useState("");
      const [postText, setPostText] = useState("");
      const [loaded, setLoaded] = useState(false);
      const [busy, setBusy] = useState(false);
      const [showPost, setShowPost] = useState(false);
      const [notice, setNotice] = useState({ kind: "idle", text: "" });
      const [preview, setPreview] = useState(null);

      const loadPrompt = useCallback(() => {
        apiJson("/prompt-injector/prompt")
          .then((d) => {
            setPromptText(typeof d.prompt === "string" ? d.prompt : "");
            setPostText(typeof d.postPrompt === "string" ? d.postPrompt : "");
            if (d.postPrompt && String(d.postPrompt).trim()) setShowPost(true);
            setLoaded(true);
          })
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }));
      }, []);

      useEffect(() => {
        loadPrompt();
      }, [loadPrompt]);

      const settings = (status && status.settings) || {
        enabled: true,
        injectMode: "fallback",
        order: 5000,
        postOrder: 5100,
        stripDefaultIdentity: false,
        penetrateComplete: true,
      };
      const eff = (status && status.effective) || {
        source: "none",
        activeRuleName: null,
        chars: 0,
        estimatedTokens: 0,
      };

      const updateSetting = (patch) => {
        setBusy(true);
        setNotice({ kind: "idle", text: "" });
        postJson("/prompt-injector/settings", patch)
          .then(() => {
            setNotice({ kind: "ok", text: tr("ok.saved") });
            onReload();
          })
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }))
          .finally(() => setBusy(false));
      };

      const savePrompt = (nextPrompt, nextPost) => {
        setBusy(true);
        setNotice({ kind: "idle", text: "" });
        const payload = {};
        if (typeof nextPrompt === "string") payload.prompt = nextPrompt;
        if (typeof nextPost === "string") payload.postPrompt = nextPost;
        postJson("/prompt-injector/prompt", payload)
          .then((d) => {
            setPromptText(d.prompt || "");
            setPostText(d.postPrompt || "");
            setNotice({ kind: "ok", text: tr("ok.saved") });
            onReload();
          })
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }))
          .finally(() => setBusy(false));
      };

      const openPreview = () => {
        setBusy(true);
        postJson("/prompt-injector/preview", {})
          .then((d) => setPreview(d))
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }))
          .finally(() => setBusy(false));
      };

      const posPreset =
        settings.order === -500
          ? "head"
          : settings.order === 5000
            ? "mid"
            : settings.order === 10500
              ? "tail"
              : "custom";

      return h(
        "div",
        { className: "dshpi-section" },
        // 顶部标题栏
        h(
          "div",
          { className: "dshpi-header" },
          h(
            "div",
            null,
            h(
              "h3",
              { className: "dshpi-header-title" },
              tr("title.main"),
              h(
                "span",
                { className: "dshpi-pill " + (settings.enabled ? "is-ok" : "is-miss") },
                settings.enabled ? tr("status.on") : tr("status.off"),
              ),
            ),
            h("p", { className: "dshpi-header-sub" }, tr("subtitle.main")),
          ),
          h(
            "div",
            { className: "dshpi-row" },
            h(Btn, { tiny: true, disabled: busy, onClick: openPreview }, tr("btn.preview")),
            h(
              Btn,
              {
                tiny: true,
                disabled: busy,
                onClick: () => {
                  onReload();
                  loadPrompt();
                },
              },
              tr("btn.refresh"),
            ),
          ),
        ),

        // 3 列概览卡片
        h(
          "div",
          { className: "dshpi-metrics" },
          h(
            "div",
            { className: "dshpi-metric" },
            h("span", { className: "dshpi-metric-label" }, tr("metric.source")),
            h("span", { className: "dshpi-metric-val" }, tr("source." + (eff.source || "none"))),
            h(
              "span",
              { className: "dshpi-metric-sub" },
              eff.activeRuleName ? "Rule · " + eff.activeRuleName : "Mode · " + settings.injectMode,
            ),
          ),
          h(
            "div",
            { className: "dshpi-metric" },
            h("span", { className: "dshpi-metric-label" }, tr("metric.size")),
            h("span", { className: "dshpi-metric-val" }, eff.chars + " chars"),
            h("span", { className: "dshpi-metric-sub" }, "~" + eff.estimatedTokens + " tokens"),
          ),
          h(
            "div",
            { className: "dshpi-metric" },
            h("span", { className: "dshpi-metric-label" }, tr("metric.position")),
            h("span", { className: "dshpi-metric-val" }, "order " + settings.order),
            h(
              "span",
              { className: "dshpi-metric-sub" },
              settings.penetrateComplete ? "complete:true 穿透开启" : "标准 section 模式",
            ),
          ),
        ),

        // 原生风格设置行列表
        h(
          "div",
          { className: "dshpi-rows" },
          h(
            "div",
            { className: "dshpi-setting-row" },
            h(
              "div",
              { className: "dshpi-setting-text" },
              h("span", { className: "dshpi-setting-title" }, tr("opt.enableTitle")),
              h("span", { className: "dshpi-setting-desc" }, tr("opt.enableDesc")),
            ),
            h(
              "div",
              { className: "dshpi-setting-ctrl" },
              h(Toggle, {
                checked: Boolean(settings.enabled),
                disabled: busy,
                label: tr("opt.enableTitle"),
                onChange: (v) => updateSetting({ enabled: v }),
              }),
            ),
          ),
          h(
            "div",
            { className: "dshpi-setting-row" },
            h(
              "div",
              { className: "dshpi-setting-text" },
              h("span", { className: "dshpi-setting-title" }, tr("mode.label")),
              h("span", { className: "dshpi-setting-desc" }, tr("mode.desc")),
            ),
            h(
              "div",
              { className: "dshpi-setting-ctrl" },
              h(
                "select",
                {
                  className: "dshpi-field",
                  value: settings.injectMode,
                  disabled: busy,
                  onChange: (e) => updateSetting({ injectMode: e.target.value }),
                },
                h("option", { value: "fallback" }, tr("mode.fallback")),
                h("option", { value: "combine" }, tr("mode.combine")),
                h("option", { value: "rule-only" }, tr("mode.rule-only")),
              ),
            ),
          ),
          h(
            "div",
            { className: "dshpi-setting-row" },
            h(
              "div",
              { className: "dshpi-setting-text" },
              h("span", { className: "dshpi-setting-title" }, tr("pos.label")),
              h("span", { className: "dshpi-setting-desc" }, tr("pos.desc")),
            ),
            h(
              "div",
              { className: "dshpi-setting-ctrl" },
              h(
                "select",
                {
                  className: "dshpi-field",
                  value: posPreset,
                  disabled: busy,
                  onChange: (e) => {
                    const v = e.target.value;
                    if (v === "head") updateSetting({ order: -500 });
                    else if (v === "mid") updateSetting({ order: 5000 });
                    else if (v === "tail") updateSetting({ order: 10500 });
                  },
                },
                h("option", { value: "head" }, tr("pos.head")),
                h("option", { value: "mid" }, tr("pos.mid")),
                h("option", { value: "tail" }, tr("pos.tail")),
                h("option", { value: "custom" }, tr("pos.custom")),
              ),
              h("input", {
                className: "dshpi-field dshpi-field-num",
                type: "number",
                value: settings.order,
                disabled: busy,
                onChange: (e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) updateSetting({ order: n });
                },
              }),
            ),
          ),
          h(
            "div",
            { className: "dshpi-setting-row" },
            h(
              "div",
              { className: "dshpi-setting-text" },
              h("span", { className: "dshpi-setting-title" }, tr("opt.penetrate")),
              h("span", { className: "dshpi-setting-desc" }, tr("opt.penetrateDesc")),
            ),
            h(
              "div",
              { className: "dshpi-setting-ctrl" },
              h(Toggle, {
                checked: Boolean(settings.penetrateComplete),
                disabled: busy,
                label: tr("opt.penetrate"),
                onChange: (v) => updateSetting({ penetrateComplete: v }),
              }),
            ),
          ),
          h(
            "div",
            { className: "dshpi-setting-row" },
            h(
              "div",
              { className: "dshpi-setting-text" },
              h("span", { className: "dshpi-setting-title" }, tr("opt.stripId")),
              h("span", { className: "dshpi-setting-desc" }, tr("opt.stripIdDesc")),
            ),
            h(
              "div",
              { className: "dshpi-setting-ctrl" },
              h(Toggle, {
                checked: Boolean(settings.stripDefaultIdentity),
                disabled: busy,
                label: tr("opt.stripId"),
                onChange: (v) => updateSetting({ stripDefaultIdentity: v }),
              }),
            ),
          ),
        ),

        // 主提示词编辑区
        h(
          "div",
          { className: "dshpi-section-head", style: { marginTop: 4 } },
          h("h4", { className: "dshpi-section-title" }, tr("prompt.title")),
          h(
            "div",
            { className: "dshpi-row" },
            h(
              "span",
              { className: "dshpi-hint" },
              tr("unit.chars", { chars: promptText.length, tokens: estimateTokens(promptText) }),
            ),
            h(Notice, { notice }),
            h(
              Btn,
              {
                tiny: true,
                kind: "primary",
                disabled: busy || !loaded,
                onClick: () => savePrompt(promptText, undefined),
              },
              tr("btn.save"),
            ),
            h(
              Btn,
              {
                tiny: true,
                disabled: busy || !loaded || !promptText,
                onClick: () => savePrompt("", undefined),
              },
              tr("btn.clear"),
            ),
          ),
        ),
        h("textarea", {
          className: "dshpi-area",
          value: promptText,
          spellCheck: false,
          placeholder: tr("prompt.placeholder"),
          onChange: (e) => setPromptText(e.target.value),
        }),
        h("p", { className: "dshpi-hint" }, tr("prompt.hint")),

        // 可折叠后置提示词
        h(
          "div",
          { className: "dshpi-section-head", style: { marginTop: 4 } },
          h(
            "button",
            {
              type: "button",
              className: "dshpi-collapse-btn",
              style: { width: "auto" },
              onClick: () => setShowPost((v) => !v),
            },
            h("span", { className: "dshpi-section-title" }, (showPost ? "▾ " : "▸ ") + tr("post.title")),
          ),
          showPost
            ? h(
                Btn,
                {
                  tiny: true,
                  kind: "primary",
                  disabled: busy || !loaded,
                  onClick: () => savePrompt(undefined, postText),
                },
                tr("btn.savePost"),
              )
            : null,
        ),
        showPost
          ? h("textarea", {
              className: "dshpi-area dshpi-area-sm",
              value: postText,
              spellCheck: false,
              placeholder: tr("post.placeholder"),
              onChange: (e) => setPostText(e.target.value),
            })
          : null,

        // 预览弹窗
        preview
          ? h(
              "div",
              {
                className: "dshpi-modal-bg",
                role: "dialog",
                "aria-modal": "true",
                onClick: () => setPreview(null),
              },
              h(
                "div",
                { className: "dshpi-modal", onClick: (e) => e.stopPropagation() },
                h(
                  "div",
                  { className: "dshpi-section-head" },
                  h("h4", { className: "dshpi-header-title", style: { fontSize: 15 } }, tr("preview.title")),
                  h(Btn, { tiny: true, onClick: () => setPreview(null) }, tr("btn.close")),
                ),
                h(
                  "div",
                  { className: "dshpi-modal-body" },
                  !preview.sections || preview.sections.length === 0
                    ? h("p", { className: "dshpi-empty" }, tr("preview.empty"))
                    : preview.sections.map((sec) =>
                        h(
                          "div",
                          { key: sec.name },
                          h(
                            "div",
                            { className: "dshpi-row", style: { marginBottom: 6 } },
                            h("span", { className: "dshpi-pill is-accent" }, sec.name),
                            h(
                              "span",
                              { className: "dshpi-hint" },
                              "order=" + sec.order + " · " + sec.chars + " chars · ~" + sec.estimatedTokens + " tokens",
                            ),
                          ),
                          h("pre", { className: "dshpi-pre" }, sec.text),
                        ),
                      ),
                ),
              ),
            )
          : null,
      );
    }

    /* ============================================================
     * 6. 规则集管理区
     * ========================================================== */
    function RulesSection({ onChanged }) {
      const [rulesState, setRulesState] = useState(null);
      const [editId, setEditId] = useState(null);
      const [editName, setEditName] = useState("");
      const [editDesc, setEditDesc] = useState("");
      const [editContent, setEditContent] = useState("");
      const [newId, setNewId] = useState("");
      const [newName, setNewName] = useState("");
      const [newDesc, setNewDesc] = useState("");
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState({ kind: "idle", text: "" });

      const loadRules = useCallback(() => {
        postJson("/prompt-injector/rules", { op: "status" })
          .then((d) => setRulesState(d))
          .catch((e) => {
            setRulesState({ ok: false, rules: [], active: null });
            setNotice({ kind: "error", text: tr("err.prefix") + e.message });
          });
      }, []);

      useEffect(() => {
        loadRules();
      }, [loadRules]);

      const runOp = (op, payload, after) => {
        setBusy(true);
        setNotice({ kind: "idle", text: "" });
        postJson("/prompt-injector/rules", Object.assign({ op }, payload || {}))
          .then((d) => {
            setRulesState(d);
            setNotice({ kind: "ok", text: tr("ok.done") });
            if (onChanged) onChanged();
            if (after) after(d);
          })
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }))
          .finally(() => setBusy(false));
      };

      const openRule = (id) => {
        setBusy(true);
        postJson("/prompt-injector/rules", { op: "read", id })
          .then((d) => {
            setEditId(d.id);
            setEditName(d.name || d.id);
            setEditDesc(d.description || "");
            setEditContent(typeof d.content === "string" ? d.content : "");
          })
          .catch((e) => setNotice({ kind: "error", text: tr("err.prefix") + e.message }))
          .finally(() => setBusy(false));
      };

      const rules = (rulesState && rulesState.rules) || [];
      const activeId = (rulesState && rulesState.active) || null;

      return h(
        "section",
        { className: "dshpi-section", "aria-label": tr("title.rules") },
        h(
          "div",
          { className: "dshpi-section-head" },
          h("h4", { className: "dshpi-section-title" }, tr("title.rules")),
          h(Notice, { notice }),
        ),
        h("p", { className: "dshpi-hint" }, tr("rules.hint")),
        h(
          "div",
          { className: "dshpi-split" },
          h(
            "div",
            { className: "dshpi-rulelist" },
            h(
              "div",
              { className: "dshpi-rulebody" },
              rules.length === 0
                ? h("p", { className: "dshpi-empty" }, tr("rules.empty"))
                : rules.map((r) => {
                    const isActive = r.id === activeId;
                    const isEdit = r.id === editId;
                    return h(
                      "div",
                      {
                        key: r.id,
                        className: "dshpi-ruleitem" + (isEdit ? " is-edit" : ""),
                        role: "button",
                        tabIndex: 0,
                        onClick: () => openRule(r.id),
                        onKeyDown: (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openRule(r.id);
                          }
                        },
                      },
                      h(
                        "div",
                        { className: "dshpi-rule-main" },
                        h(
                          "span",
                          { className: "dshpi-rule-name" },
                          r.name !== r.id ? r.name + " (" + r.id + ")" : r.id,
                          isActive ? h("span", { className: "dshpi-pill is-ok" }, tr("btn.inUse")) : null,
                        ),
                        h(
                          "span",
                          { className: "dshpi-rule-meta" },
                          [formatSize(r.size), r.description].filter(Boolean).join(" · "),
                        ),
                      ),
                      h(
                        "div",
                        { className: "dshpi-rule-ops" },
                        h(
                          Btn,
                          {
                            tiny: true,
                            kind: isActive ? "" : "primary",
                            disabled: busy,
                            onClick: (e) => {
                              e.stopPropagation();
                              runOp(isActive ? "deactivate" : "activate", { id: r.id });
                            },
                          },
                          isActive ? tr("btn.stop") : tr("btn.use"),
                        ),
                        h(
                          Btn,
                          {
                            tiny: true,
                            kind: "danger",
                            disabled: busy,
                            onClick: (e) => {
                              e.stopPropagation();
                              if (!window.confirm(tr("rules.confirmDelete", { id: r.id }))) return;
                              if (editId === r.id) {
                                setEditId(null);
                                setEditContent("");
                              }
                              runOp("delete", { id: r.id });
                            },
                          },
                          tr("btn.delete"),
                        ),
                      ),
                    );
                  }),
            ),
            h(
              "div",
              { className: "dshpi-create" },
              h(
                "div",
                { className: "dshpi-create-row" },
                h("input", {
                  className: "dshpi-field",
                  placeholder: tr("rules.ph.id"),
                  value: newId,
                  onChange: (e) => setNewId(e.target.value),
                }),
                h("input", {
                  className: "dshpi-field",
                  placeholder: tr("rules.ph.name"),
                  value: newName,
                  onChange: (e) => setNewName(e.target.value),
                }),
                h("input", {
                  className: "dshpi-field",
                  placeholder: tr("rules.ph.desc"),
                  value: newDesc,
                  onChange: (e) => setNewDesc(e.target.value),
                }),
                h(
                  Btn,
                  {
                    tiny: true,
                    kind: "primary",
                    disabled: busy,
                    onClick: () => {
                      const id = newId.trim();
                      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) {
                        setNotice({ kind: "error", text: tr("rules.needId") });
                        return;
                      }
                      const displayName = newName.trim() || id;
                      const desc = newDesc.trim();
                      runOp("save", { id, name: displayName, description: desc, content: "" }, () => {
                        setEditId(id);
                        setEditName(displayName);
                        setEditDesc(desc);
                        setEditContent("");
                        setNewId("");
                        setNewName("");
                        setNewDesc("");
                      });
                    },
                  },
                  tr("btn.create"),
                ),
              ),
            ),
          ),

          h(
            "div",
            { className: "dshpi-editor" },
            editId
              ? [
                  h(
                    "div",
                    { key: "meta", className: "dshpi-row" },
                    h("span", { className: "dshpi-pill is-accent" }, editId),
                    h("input", {
                      className: "dshpi-field",
                      style: { flex: "1 1 150px" },
                      placeholder: tr("rules.ph.name"),
                      value: editName,
                      onChange: (e) => setEditName(e.target.value),
                    }),
                    h("input", {
                      className: "dshpi-field",
                      style: { flex: "2 1 180px" },
                      placeholder: tr("rules.ph.desc"),
                      value: editDesc,
                      onChange: (e) => setEditDesc(e.target.value),
                    }),
                  ),
                  h("textarea", {
                    key: "body",
                    className: "dshpi-area",
                    value: editContent,
                    spellCheck: false,
                    placeholder: tr("rules.ph.body"),
                    onChange: (e) => setEditContent(e.target.value),
                  }),
                  h(
                    "div",
                    { key: "ops", className: "dshpi-row" },
                    h(
                      Btn,
                      {
                        tiny: true,
                        kind: "primary",
                        disabled: busy,
                        onClick: () =>
                          runOp("save", {
                            id: editId,
                            name: editName,
                            description: editDesc,
                            content: editContent,
                          }),
                      },
                      tr("btn.saveRule"),
                    ),
                    h(
                      "span",
                      { className: "dshpi-hint" },
                      tr("unit.chars", {
                        chars: editContent.length,
                        tokens: estimateTokens(editContent),
                      }),
                    ),
                  ),
                ]
              : h("div", { className: "dshpi-editor-empty" }, tr("rules.pick")),
          ),
        ),
      );
    }

    /* ============================================================
     * 7. 实时装配诊断区（可折叠）
     * ========================================================== */
    function DiagnosticSection({ lastAssembly }) {
      const [open, setOpen] = useState(false);

      return h(
        "section",
        { className: "dshpi-section", "aria-label": tr("title.diag") },
        h(
          "button",
          {
            type: "button",
            className: "dshpi-collapse-btn",
            "aria-expanded": open ? "true" : "false",
            onClick: () => setOpen((v) => !v),
          },
          h("span", { className: "dshpi-section-title" }, (open ? "▾ " : "▸ ") + tr("title.diag")),
          lastAssembly
            ? h(
                "span",
                { className: "dshpi-pill is-ok" },
                lastAssembly.sectionCount + " sections · " + lastAssembly.totalChars + " chars",
              )
            : h("span", { className: "dshpi-pill is-miss" }, "Idle"),
        ),
        open
          ? h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 10 } },
              h("p", { className: "dshpi-hint" }, tr("diag.hint")),
              !lastAssembly || !Array.isArray(lastAssembly.sections)
                ? h("p", { className: "dshpi-empty" }, tr("diag.empty"))
                : h(
                    "div",
                    { className: "dshpi-table-wrap" },
                    h(
                      "table",
                      { className: "dshpi-table" },
                      h(
                        "thead",
                        null,
                        h(
                          "tr",
                          null,
                          h("th", null, tr("diag.col.order")),
                          h("th", null, tr("diag.col.name")),
                          h("th", null, tr("diag.col.chars")),
                          h("th", null, tr("diag.col.tag")),
                        ),
                      ),
                      h(
                        "tbody",
                        null,
                        lastAssembly.sections.map((sec) =>
                          h(
                            "tr",
                            {
                              key: sec.index + ":" + sec.name,
                              className: sec.injectedByPlugin ? "is-mine" : "",
                            },
                            h("td", { className: "dshpi-mono" }, "#" + sec.index),
                            h(
                              "td",
                              null,
                              h("div", { className: "dshpi-mono" }, sec.name),
                              sec.preview
                                ? h(
                                    "div",
                                    { className: "dshpi-hint", style: { marginTop: 2, fontSize: 11 } },
                                    sec.preview,
                                  )
                                : null,
                            ),
                            h("td", { className: "dshpi-mono" }, sec.chars),
                            h(
                              "td",
                              null,
                              h(
                                "span",
                                {
                                  className: "dshpi-pill " + (sec.injectedByPlugin ? "is-accent" : "is-miss"),
                                },
                                sec.injectedByPlugin ? tr("diag.tag.mine") : tr("diag.tag.host"),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
            )
          : null,
      );
    }

    /* ============================================================
     * 8. 设置页根组件
     * ========================================================== */
    function SettingsRoot() {
      const [status, setStatus] = useState(null);
      const [err, setErr] = useState("");
      const mountedRef = useRef(true);

      const loadStatus = useCallback(() => {
        apiJson("/prompt-injector/status")
          .then((d) => {
            if (!mountedRef.current) return;
            setStatus(d);
            setErr("");
          })
          .catch((e) => {
            if (!mountedRef.current) return;
            setErr(e.message || String(e));
          });
      }, []);

      useEffect(() => {
        mountedRef.current = true;
        loadStatus();
        return () => {
          mountedRef.current = false;
        };
      }, [loadStatus]);

      return h(
        "div",
        { className: "dshpi-root" },
        err ? h("div", { className: "dshpi-err-bar" }, tr("err.prefix") + err) : null,
        h(PromptSection, { status, onReload: loadStatus }),
        h(RulesSection, { onChanged: loadStatus }),
        h(DiagnosticSection, { lastAssembly: status ? status.lastAssembly : null }),
      );
    }

    /* ============================================================
     * 9. Cordis 插件挂载与样式生命周期管理
     * ========================================================== */
    function mountStyles() {
      if (typeof document === "undefined") return () => {};
      const existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(CSS_ID) + "]");
      if (existing) {
        existing.textContent = CSS;
        return () => {
          try { existing.remove(); } catch { /* ignore */ }
        };
      }
      const tag = document.createElement("style");
      tag.dataset.plugin = PLUGIN_ID;
      tag.dataset.pluginCss = CSS_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return () => {
        try {
          tag.remove();
        } catch {
          // 忽略卸载异常
        }
      };
    }

    function apply(ctx) {
      if (!ctx || !ctx.slots || !ctx.locale) return;

      if (typeof ctx.effect === "function") {
        ctx.effect(() => mountStyles(), "prompt-injector: styles");
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), "prompt-injector: dictionaries");
      } else {
        mountStyles();
        ctx.locale.register(NS, { zh, en });
      }

      const t = ctx.locale.bind(NS);
      activeTranslate = t;

      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: SECTION_ID,
            order: 35,
            label: () => t("nav"),
            locale: NS,
          },
          SettingsRoot,
        ),
      );

      ctx.slots.inject("settings.section.icon", () =>
        ctx.slots.register(
          {
            name: "settings.section.icon",
            id: SECTION_ID,
            locale: NS,
          },
          SectionIcon,
        ),
      );
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
