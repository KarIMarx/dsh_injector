/**
 * 持久化存储与规则集管理模块
 *
 * 所有数据存放在 `<DSH_HOME>/prompt-injector/`（默认 `~/.dsh/prompt-injector/`），
 * 采用临时文件 + 原子重命名写入，避免并发读到半写文件。
 */

import fs from "node:fs";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const RULE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_NAME_LENGTH = 64;
export const MAX_DESC_LENGTH = 160;

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  /**
   * 注入模式：
   * - "fallback": 直接提示词优先；为空时回退使用当前启用的规则集
   * - "combine":  直接提示词与当前启用的规则集同时拼接注入
   * - "rule-only": 仅注入当前启用的规则集
   */
  injectMode: "fallback",
  order: 5000,
  postOrder: 5100,
  stripDefaultIdentity: false,
  penetrateComplete: true,
  postPrompt: "",
});

const VALID_MODES = new Set(["fallback", "combine", "rule-only"]);

/** 解析 DSH_HOME 目录 */
export function resolveDshHome(overrideHome) {
  if (typeof overrideHome === "string" && overrideHome.trim()) {
    return path.resolve(overrideHome.trim());
  }
  const envHome = process.env.DSH_HOME;
  if (typeof envHome === "string" && envHome.trim()) {
    return path.resolve(envHome.trim());
  }
  return path.join(os.homedir(), ".dsh");
}

/** 校验规则 ID 合法性（防止路径穿越） */
export function isValidRuleId(id) {
  return typeof id === "string" && RULE_ID_RE.test(id);
}

/** 规范化文本：统一换行符并去除首尾空白 */
export function normalizeText(text) {
  if (typeof text !== "string") return "";
  return text.replace(/\r\n/g, "\n").trim();
}

/** 粗略估算 Token 数（中文按 ~1.5 字符/token，英文按 ~4 字符/token） */
export function estimateTokens(text) {
  const s = normalizeText(text);
  if (!s) return 0;
  let cjk = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0) || 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  const other = s.length - cjk;
  return Math.max(1, Math.round(cjk / 1.5 + other / 4));
}

/** 规范化设置对象 */
export function normalizeSettings(raw, fallback = DEFAULT_SETTINGS) {
  const base = fallback && typeof fallback === "object" ? fallback : DEFAULT_SETTINGS;
  const src = raw && typeof raw === "object" ? raw : {};

  const injectMode = VALID_MODES.has(src.injectMode)
    ? src.injectMode
    : VALID_MODES.has(base.injectMode)
      ? base.injectMode
      : DEFAULT_SETTINGS.injectMode;

  const parseOrder = (val, defVal) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return defVal;
    return Math.max(-20000, Math.min(20000, Math.round(n)));
  };

  const order = parseOrder(src.order, parseOrder(base.order, DEFAULT_SETTINGS.order));
  const rawPostOrder = parseOrder(src.postOrder, parseOrder(base.postOrder, DEFAULT_SETTINGS.postOrder));
  const postOrder = rawPostOrder <= order ? order + 100 : rawPostOrder;

  const postPrompt =
    typeof src.postPrompt === "string"
      ? src.postPrompt.replace(/\r\n/g, "\n")
      : typeof base.postPrompt === "string"
        ? base.postPrompt
        : "";

  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : base.enabled !== false,
    injectMode,
    order,
    postOrder,
    stripDefaultIdentity:
      src.stripDefaultIdentity !== undefined
        ? Boolean(src.stripDefaultIdentity)
        : Boolean(base.stripDefaultIdentity),
    penetrateComplete:
      src.penetrateComplete !== undefined
        ? Boolean(src.penetrateComplete)
        : base.penetrateComplete !== false,
    postPrompt,
  };
}

/** 原子写入文本文件 */
async function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`,
  );
  await fsp.writeFile(tmp, content, "utf8");
  try {
    await fsp.rename(tmp, filePath);
  } catch (err) {
    // Windows 偶发目标文件短暂占用时回退覆盖写
    try {
      await fsp.writeFile(filePath, content, "utf8");
    } finally {
      await fsp.unlink(tmp).catch(() => {});
    }
    if (err && err.code !== "EPERM" && err.code !== "EACCES") {
      throw err;
    }
  }
}

/**
 * 创建提示词与规则存储实例
 * @param {{ dshHome?: string, dataDir?: string, defaults?: Partial<typeof DEFAULT_SETTINGS> }} options
 */
export function createPromptStore(options = {}) {
  const dshHome = resolveDshHome(options.dshHome);
  const rootDir =
    typeof options.dataDir === "string" && options.dataDir.trim()
      ? path.resolve(options.dataDir.trim())
      : path.join(dshHome, "prompt-injector");
  const rulesRoot = path.join(rootDir, "rules");
  const settingsPath = path.join(rootDir, "settings.json");
  const promptPath = path.join(rootDir, "prompt.md");
  const statePath = path.join(rulesRoot, "state.json");
  const baseDefaults = normalizeSettings(options.defaults, DEFAULT_SETTINGS);

  function ruleContentPath(id) {
    if (!isValidRuleId(id)) throw new Error(`非法规则 ID: ${id}`);
    return path.join(rulesRoot, `${id}.md`);
  }

  function ruleMetaPath(id) {
    if (!isValidRuleId(id)) throw new Error(`非法规则 ID: ${id}`);
    return path.join(rulesRoot, `${id}.json`);
  }

  function readJsonSync(fp, fallback) {
    try {
      return JSON.parse(fs.readFileSync(fp, "utf8"));
    } catch {
      return fallback;
    }
  }

  function readTextSync(fp) {
    try {
      return fs.readFileSync(fp, "utf8");
    } catch {
      return "";
    }
  }

  /** 同步读取当前配置（供 systemPrompt.section 回调实时调用） */
  function readSettingsSync() {
    const saved = readJsonSync(settingsPath, null);
    return normalizeSettings(saved, baseDefaults);
  }

  async function saveSettings(patch) {
    const current = readSettingsSync();
    const next = normalizeSettings({ ...current, ...(patch || {}) }, baseDefaults);
    if (Buffer.byteLength(next.postPrompt, "utf8") > MAX_TEXT_BYTES) {
      throw new Error("后置提示词超过 256 KB 限制");
    }
    await writeFileAtomic(settingsPath, JSON.stringify(next, null, 2) + "\n");
    return next;
  }

  /** 同步读取主提示词正文 */
  function readPromptSync() {
    return readTextSync(promptPath);
  }

  async function savePrompt(text) {
    if (typeof text !== "string") throw new Error("提示词必须为字符串");
    if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) {
      throw new Error("提示词超过 256 KB 限制");
    }
    const normalized = text.replace(/\r\n/g, "\n");
    await writeFileAtomic(promptPath, normalized);
    return normalized;
  }

  /** 同步读取当前启用的规则 ID */
  function readActiveRuleIdSync() {
    const state = readJsonSync(statePath, null);
    const active = state?.active;
    return isValidRuleId(active) ? active : null;
  }

  function readRuleMetaSync(id) {
    const raw = readJsonSync(ruleMetaPath(id), null);
    const name =
      typeof raw?.name === "string" && raw.name.trim()
        ? raw.name.trim().slice(0, MAX_NAME_LENGTH)
        : id;
    const description =
      typeof raw?.description === "string"
        ? raw.description.trim().slice(0, MAX_DESC_LENGTH)
        : "";
    const updatedAt = typeof raw?.updatedAt === "string" ? raw.updatedAt : null;
    return { name, description, updatedAt };
  }

  /** 同步解析当前应注入的主体文本及其来源 */
  function resolveEffectivePromptSync() {
    const settings = readSettingsSync();
    const directText = normalizeText(readPromptSync());
    const activeId = readActiveRuleIdSync();
    let ruleText = "";
    let activeMeta = null;

    if (activeId) {
      try {
        ruleText = normalizeText(readTextSync(ruleContentPath(activeId)));
        activeMeta = readRuleMetaSync(activeId);
      } catch {
        ruleText = "";
      }
    }

    let text = "";
    let source = "none";
    let usedRuleId = null;

    if (settings.injectMode === "rule-only") {
      if (ruleText) {
        text = ruleText;
        source = "rule";
        usedRuleId = activeId;
      }
    } else if (settings.injectMode === "combine") {
      const parts = [];
      if (directText) parts.push(directText);
      if (ruleText) parts.push(ruleText);
      text = parts.join("\n\n");
      if (directText && ruleText) {
        source = "combined";
        usedRuleId = activeId;
      } else if (directText) {
        source = "prompt";
      } else if (ruleText) {
        source = "rule";
        usedRuleId = activeId;
      }
    } else {
      // fallback 模式：主提示词优先；为空时回退激活规则集
      if (directText) {
        text = directText;
        source = "prompt";
      } else if (ruleText) {
        text = ruleText;
        source = "rule";
        usedRuleId = activeId;
      }
    }

    const postText = normalizeText(settings.postPrompt);
    const combinedTotal = [text, postText].filter(Boolean).join("\n\n");

    return {
      settings,
      text,
      postText,
      source,
      activeRuleId: activeId,
      activeRuleName: activeMeta?.name || null,
      usedRuleId,
      chars: combinedTotal.length,
      estimatedTokens: estimateTokens(combinedTotal),
    };
  }

  async function listRules() {
    const items = [];
    try {
      const entries = await fsp.readdir(rulesRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        const id = entry.name.slice(0, -3);
        if (!isValidRuleId(id)) continue;
        let size = 0;
        let mtime = null;
        try {
          const stat = await fsp.stat(path.join(rulesRoot, entry.name));
          size = stat.size;
          mtime = stat.mtime.toISOString();
        } catch {
          // 忽略并发删除
        }
        const meta = readRuleMetaSync(id);
        items.push({
          id,
          name: meta.name,
          description: meta.description,
          size,
          updatedAt: meta.updatedAt || mtime,
        });
      }
    } catch {
      // 目录尚未创建时返回空列表
    }
    items.sort((a, b) => a.id.localeCompare(b.id));
    return items;
  }

  async function readRule(id) {
    if (!isValidRuleId(id)) throw new Error(`非法规则 ID: ${id}`);
    const fp = ruleContentPath(id);
    try {
      const content = await fsp.readFile(fp, "utf8");
      const meta = readRuleMetaSync(id);
      return {
        id,
        name: meta.name,
        description: meta.description,
        updatedAt: meta.updatedAt,
        content,
        size: Buffer.byteLength(content, "utf8"),
      };
    } catch (err) {
      if (err && err.code === "ENOENT") return null;
      throw err;
    }
  }

  async function saveRule(id, content, meta = {}) {
    if (!isValidRuleId(id)) throw new Error("规则 ID 仅支持字母、数字、点、下划线和连字符（1-64 位）");
    const body = typeof content === "string" ? content.replace(/\r\n/g, "\n") : "";
    if (Buffer.byteLength(body, "utf8") > MAX_TEXT_BYTES) {
      throw new Error("规则正文超过 256 KB 限制");
    }
    const prevMeta = readRuleMetaSync(id);
    const nextMeta = {
      name:
        typeof meta.name === "string" && meta.name.trim()
          ? meta.name.trim().slice(0, MAX_NAME_LENGTH)
          : prevMeta.name || id,
      description:
        typeof meta.description === "string"
          ? meta.description.trim().slice(0, MAX_DESC_LENGTH)
          : prevMeta.description || "",
      updatedAt: new Date().toISOString(),
    };
    await writeFileAtomic(ruleContentPath(id), body);
    await writeFileAtomic(ruleMetaPath(id), JSON.stringify(nextMeta, null, 2) + "\n");
    return {
      id,
      ...nextMeta,
      size: Buffer.byteLength(body, "utf8"),
    };
  }

  async function setActiveRule(id) {
    if (id === null || id === "") {
      await writeFileAtomic(statePath, JSON.stringify({ active: null }, null, 2) + "\n");
      return null;
    }
    if (!isValidRuleId(id)) throw new Error(`非法规则 ID: ${id}`);
    const existing = await readRule(id);
    if (!existing) throw new Error(`规则不存在: ${id}`);
    await writeFileAtomic(statePath, JSON.stringify({ active: id }, null, 2) + "\n");
    return id;
  }

  async function deleteRule(id) {
    if (!isValidRuleId(id)) throw new Error(`非法规则 ID: ${id}`);
    await fsp.unlink(ruleContentPath(id)).catch((err) => {
      if (err?.code !== "ENOENT") throw err;
    });
    await fsp.unlink(ruleMetaPath(id)).catch((err) => {
      if (err?.code !== "ENOENT") throw err;
    });
    if (readActiveRuleIdSync() === id) {
      await setActiveRule(null);
    }
  }

  return {
    dshHome,
    rootDir,
    rulesRoot,
    settingsPath,
    promptPath,
    readSettingsSync,
    saveSettings,
    readPromptSync,
    savePrompt,
    readActiveRuleIdSync,
    resolveEffectivePromptSync,
    listRules,
    readRule,
    saveRule,
    setActiveRule,
    deleteRule,
  };
}
