<div align="center">

# 🧩 dsh-prompt-injector

**DeepSeek Harness `0.2.x / 0.3.x / 0.4.x` 纯运行时系统提示词注入与规则集管理插件**

[![CI](https://github.com/KarIMarx/dsh_injector/actions/workflows/test.yml/badge.svg)](https://github.com/KarIMarx/dsh_injector/actions/workflows/test.yml)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.x%20%7C%200.3.x%20%7C%200.4.x-4176e6)](https://github.com/KarIMarx/dsh_injector)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-3fb97a)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-informational)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

零 `app.asar` 修改 · 热生效无需重启 · 多套规则集切换 · 原生深/浅主题设置页 · 实时装配诊断

[✨ 核心功能](#-核心功能) · [⚙️ 工作原理](#️-工作原理) · [📦 安装方式](#-安装方式) · [📖 操作指南](#-操作指南) · [🔒 安全机制](#-安全机制)

</div>

---

> [!NOTE]
> **版本兼容性**：同时兼容 **DeepSeek Harness `0.2.x`、`0.3.x` 与 `0.4.x`（已在 `0.4.0-rc.1` 验证）**（支持 `0.3.x+` Desktop `dsh-app://app/` 协议与 `assembly.systemUpdates()` 模型，兼容 Web 与 Headless 模式）。由于 DSH 仍在快速迭代期，若后续版本调整了 `dsh-system-prompt` 或设置页 Slot 契约，可能需要同步跟进适配。

---

## ✨ 核心功能

| 模块 | 能力说明 |
| :--- | :--- |
| **三层纯运行时注入引擎** | 基于标准 Cordis 可逆副作用实现，**不修改、不解包官方 `app.asar`**，保存后下一次对话即热生效，禁用或卸载立即无痕恢复。 |
| **灵活的三种注入模式** | 支持 **回退模式（`fallback`）**、**合并模式（`combine`）** 与 **仅规则模式（`rule-only`）**，并额外提供独立的 **后置提示词（`postPrompt`）**。 |
| **精细位置与穿透控制** | 可按头部（`-500`）/ 中段（`5000`）/ 尾部（`10500`）或任意自定义 `order` 注入；支持穿透 `complete: true` 独占段与可选移除默认 `harness:identity`。 |
| **多套 Markdown 规则集库** | 独立维护代码规范、代码审计、文档撰写等多套场景规则，支持一键启用/停用/编辑/删除，原子写入存储于 `~/.dsh/prompt-injector/`。 |
| **原生主题设置页 UI** | 注册到 DSH 设置页独立分栏，100% 复用官方 Design Platform CSS Token（`--dsw-alias-*`），自动适配系统深/浅主题与中英文界面。 |
| **预览与实时装配诊断** | 内置**注入片段预览弹窗**与**最近一次装配诊断（Last Assembly Inspector）**，无需抓包即可直观核验 `system` 分段结构与字符/Token 占用。 |

---

## ⚙️ 工作原理

在 DeepSeek Harness 中，每一轮对话的 `ReactLoopAgent.preStep()` 都会调用 `ctx.systemPrompt.assemble()` 组装系统提示词。本插件通过三层可逆机制切入装配阶段，所有正文均声明 `interpolate: false`，防止文本中出现 `{{变量}}` 字面量导致模板解析报错：

```mermaid
flowchart LR
    A["ReactLoopAgent.preStep()"] --> B["① systemPrompt.section()<br/>注册 main & post 动态段"]
    B --> C["② system-prompt/assemble<br/>Waterfall 排序与可选清洗"]
    C --> D["③ assemble() 可逆包装<br/>穿透 complete:true 独占段"]
    D --> E["renderPrompt() 落盘为<br/>system/message 并发送"]
```

### DSH 原生 System Prompt 位置坐标参考

```text
-1000  HARNESS_IDENTITY            官方默认身份声明（可在插件内选择性移除）
 -500  ◀── [插件预设：头部]          确立全局角色、语气与最高原则（首因效应）
    0  DEPLOYMENT_PERSONA_PREFIX   Preset 人设前缀（standard / cordis 等）
  500  PLAN_POLICY / TEAM_POLICY   计划模式、多智能体团队策略
 1000  TOOL_* (1000 ~ 1710)        内置工具使用规范与边界说明
 5000  TOOLS_SDK / ◀── [默认中段]   编码规范、工作流约定、领域知识（最稳妥）
 9900  STRUCTURED_OUTPUT           结构化输出格式约束
10200  DEPLOYMENT_PERSONA_SUFFIX   Preset 人设后缀
10500  ◀── [插件预设：尾部 / post]  强输出格式、精简回答约束、收尾检查（近因效应）
```

---

## 📦 安装方式

### 方式一：DSH 命令行一键安装（推荐）

```bash
dsh plugin add git+https://github.com/KarIMarx/dsh_injector.git
```

安装完成后，**完全退出并重启 DeepSeek Harness** 即可在左侧 **设置 → 提示词注入** 中看到插件页面。

<details>
<summary><b>方式二：克隆到本地手动链接（适合二次开发与调试）</b></summary>

以下以 Desktop Profile（`~/.dsh/profiles/desktop`）为例：

1. 克隆仓库到本地：
   ```bash
   git clone https://github.com/KarIMarx/dsh_injector.git
   ```
2. 编辑 `~/.dsh/profiles/desktop/package.json`，在 `dependencies` 中添加本地链接，并在 `dsh.profile.bundles` 末尾加入 `"dsh-prompt-injector"`：
   ```json
   {
     "dependencies": {
       "dsh-prompt-injector": "link:/path/to/dsh_injector"
     },
     "dsh": {
       "profile": {
         "bundles": [
           "...",
           "dsh-prompt-injector"
         ]
       }
     }
   }
   ```
3. 在 `~/.dsh/profiles/desktop` 目录下执行依赖链接：
   - 通用：`pnpm install --offline`
   - Windows PowerShell 直接创建目录联接：
     ```powershell
     New-Item -ItemType Junction `
       -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-prompt-injector" `
       -Target "C:\path\to\dsh_injector"
     ```
4. 完全退出并重启 DeepSeek Harness。

</details>

---

## 📖 操作指南

重启 DeepSeek Harness 后，点击左下角 **设置（Settings）** → 在左侧导航栏选择 **「提示词注入 / Prompt Injector」**。

### 1. 策略配置（点击即热生效）

页面顶部提供 **3 张实时概览指标卡**（当前生效来源、有效注入体积与估算 Token、位置与穿透状态），下方可直接调节全部运行策略：

| 设置项 | 说明 |
| :--- | :--- |
| **启用提示词注入** | 全局总开关，随时一键暂停或恢复，不影响已保存的提示词与规则集。 |
| **注入模式** | • `fallback`（默认）：主提示词优先；主提示词为空时自动回退激活规则集。<br>• `combine`：同时拼接「主提示词 + 激活规则集」（适合人设 + 场景规则组合）。<br>• `rule-only`：忽略主提示词，仅注入当前激活的规则集。 |
| **插入顺序（`order`）** | 快捷选择 `头部 (-500)` / `中段 (5000)` / `尾部 (10500)`，或自定义 `-20000 ~ 20000` 之间的任意整数。 |
| **穿透 `complete:true` 独占段** | 建议保持开启。当某些 Agent Preset 声明独占提示词时，自动补回本插件的注入段。 |
| **移除默认身份段** | 可选关闭官方默认的 `harness:identity` 前缀段，适合需要完全自定义人设的场景。 |

### 2. 编辑主提示词与后置提示词

1. 在 **主提示词** 编辑框内编写 Markdown 指令（右上角实时统计字符数与估算 Token 数），点击 **保存** 即可在下一次对话中生效。
2. 点击展开 **▸ 后置提示词（可选）**，可填写追加在更靠后位置（`postOrder`）的收尾格式约束，点击 **保存后置**。
3. 点击右上角 **预览注入**，可在弹窗中直接检查最终会被拼装的分段名称、顺序、体积与完整正文。

### 3. 使用规则集库快速切换场景

1. 在 **规则集库** 底部的快捷栏中依次填写：
   - **规则 ID**：字母或数字开头，仅允许字母、数字、`.`、`_`、`-`（如 `code-review`）
   - **显示名称**：如 `代码评审规范`
   - **简短说明**（可选）
   点击 **新建** 后将自动在下方编辑器打开。
2. 编写该规则集的 Markdown 正文并点击 **保存规则**。
3. 在上方列表中点击任意规则的 **启用**（出现绿色 `生效中` 标签），即可按当前注入模式生效；不需要时点击 **停用** 或 **删除**。

### 4. 实时核验注入是否生效

1. 回到聊天窗口，发送任意一条对话消息。
2. 重新打开 **设置 → 提示词注入**，点击右上角 **刷新**。
3. 展开底部的 **▸ 最近一次装配诊断**：
   - 表格将列出最近一次真实对话中 `ctx.systemPrompt.assemble()` 产出的所有分段；
   - 看到带蓝色 **「本插件」** 标签高亮的 `prompt-injector:main`（及 `prompt-injector:post`）条目，即代表提示词已准确进入发往服务器的 `system` 提示词。

> [!TIP]
> **选位与 KV Cache 最佳实践**
> - **角色与语言基调** → 放 **头部（`-500`）**；**编码规范与工作流** → 放 **中段（`5000`）**；**输出格式与精简回答要求** → 放 **尾部（`10500`）或后置提示词**。
> - 建议在**开启新会话前**切换好目标规则集，尽量避免在同一长会话中途频繁修改提示词，以最大化命中服务端前缀缓存（KV Cache），降低首字延迟与 Token 消耗。

---

## 🔒 安全机制

> [!IMPORTANT]
> 本插件仅供本机回环环境使用，**切勿将 DeepSeek Harness WebServer 端口直接暴露到公网**。

- **一次性会话令牌鉴权**：宿主每次启动都会生成 32 字节随机令牌，仅通过 DSH 原生 `webserver/index-inject` 注入受信任页面（`window.__DSH_PROMPT_INJECTOR_TOKEN__`）；所有管理 API（`/prompt-injector/*`）均使用 `crypto.timingSafeEqual` 严格校验 `x-prompt-injector-token` 请求头，阻止本机其他网页或 `Origin: null` 的沙箱 iframe 跨站读写配置。
- **回环 Host / Origin 校验**：拒绝一切非 `127.0.0.1` / `localhost` / `[::1]` 来源的请求，防范 DNS Rebinding。
- **数据隔离与原子写**：个人提示词与规则集统一存放在 `$DSH_HOME/prompt-injector/`，与插件代码完全分离；所有文件均通过临时文件 + 原子重命名写入，规则 ID 严格校验防路径穿越，单文件上限 256 KB。

---

## 📁 目录结构与开发测试

```text
dsh-prompt-injector/
├── .github/workflows/test.yml  # GitHub Actions 自动化单元测试（Node 20 & 22）
├── package.json                # DSH 双面插件清单（bundle + web client）
├── cordis.patch.yml            # 默认 Cordis 挂载条目与初始配置
├── lib/
│   ├── index.js                # 宿主侧 Cordis 入口（systemPrompt + 按需 webServer + index-inject）
│   ├── store.js                # 持久化存储与规则集管理（原子写 + ID 校验）
│   ├── injector.js             # 三层纯运行时注入引擎与装配诊断快照
│   ├── http.js                 # 本地回环 + 一次性 Token 鉴权 HTTP API
│   └── client.js               # 浏览器侧 UI 插件（window.__ModuleLoader__ 格式）
├── test/
│   └── plugin.test.mjs         # 全链路自动化单元测试
└── LICENSE                     # MIT License
```

<details>
<summary><b>本地 HTTP 管理 API 一览 & 默认配置项</b></summary>

| 端点 | 方法 | 用途 |
| :--- | :--- | :--- |
| `/prompt-injector/status` | `GET` | 获取运行状态、生效来源、规则数量与最近一次装配诊断 |
| `/prompt-injector/settings` | `GET` / `POST` | 读取或热更新运行策略配置 |
| `/prompt-injector/prompt` | `GET` / `POST` | 读取或热更新主提示词与后置提示词 |
| `/prompt-injector/rules` | `GET` / `POST` | 规则集列表与 `status / read / save / activate / deactivate / delete` 操作 |
| `/prompt-injector/preview` | `GET` / `POST` | 即时预览当前将被注入的完整分段与 Token 估算 |

</details>

### 运行自动化测试

```bash
node --test test/plugin.test.mjs
```

---

## 📄 开源协议

基于 [MIT License](./LICENSE) 开源。
