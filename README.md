# `dsh-prompt-injector`

[![CI](https://github.com/KarIMarx/dsh_injector/actions/workflows/test.yml/badge.svg)](https://github.com/KarIMarx/dsh_injector/actions/workflows/test.yml)

专为 **DeepSeek Harness `0.2.2+`**（Web / Electron Desktop / Headless）设计的**纯运行时系统提示词注入与规则集管理插件**。

所有能力均基于 Cordis 标准插件生命周期与可逆副作用实现，**不修改、不解包官方 `app.asar`**，禁用或卸载即可无痕恢复原状。

> **兼容版本**：已在 DeepSeek Harness `0.2.2-rc.5`（Desktop & Web）实测通过。DSH 尚处 `0.2.x` 快速迭代期，后续版本如调整 `dsh-system-prompt` 或设置页 Slot 契约时可能需要同步适配。

---

## 核心特性

1. **三层纯运行时注入引擎（零 ASAR 改动）**
   - **动态 Section 注册**：通过 `ctx.systemPrompt.section()` 注册 `prompt-injector:main` 与 `prompt-injector:post`，每次对话实时读取磁盘配置，**保存后下一次请求立即热生效**（无需重启 DSH）。
   - **Waterfall 拦截**：监听 `system-prompt/assemble`（`global: true, prepend: true`），支持按头部（`order < 0`）/ 中段 / 尾部控制插入位置，以及可选开关移除 `harness:identity`。
   - **穿透 `complete: true` 独占段**：可逆包装 `ctx.systemPrompt.assemble()`，即使当前 Agent Preset 声明了 `complete: true` 独占段，也能在返回前将自定义提示词补回最终 `PromptAssembly`（卸载时无痕还原原方法）。
2. **三种注入模式 + 多套规则集管理**
   - `fallback`（回退模式）：主提示词优先；为空时自动注入当前激活的规则集。
   - `combine`（合并模式）：同时拼接主提示词与激活规则集。
   - `rule-only`（仅规则模式）：只注入当前激活的规则集。
   - 数据存放在 `~/.dsh/prompt-injector/`（与插件代码目录完全隔离），全部采用临时文件 + 原子重命名写入。
3. **原生融入 DSH `0.2.2` 设置页 UI**
   - 注册到设置页独立分栏（`settings.section` + `settings.section.icon`），完整继承 DSH 原生 Design Platform CSS Token（`--dsw-alias-*`），自动适配深/浅主题与中英文切换。
   - 内置**注入预览弹窗**与**实时装配诊断面板（Last Assembly Inspector）**：直观查看最近一次对话 `ctx.systemPrompt.assemble()` 的全部分段、字符数与来源标记。

---

## 安装方式

### 方式一：通过 DSH 插件命令直接安装（推荐）

```bash
dsh plugin add git+https://github.com/KarIMarx/dsh_injector.git
```

安装完成后重启 DeepSeek Harness 即可在 **设置 → 提示词注入** 中使用。

### 方式二：克隆到本地开发并手动链接到 Profile

> 以下以 Desktop Profile（`~/.dsh/profiles/desktop`）为例。

1. 克隆仓库：
   ```bash
   git clone https://github.com/KarIMarx/dsh_injector.git
   ```
2. 在 `~/.dsh/profiles/desktop/package.json` 的 `dependencies` 中添加本地链接，并在 `dsh.profile.bundles` 末尾加入 `"dsh-prompt-injector"`：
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
3. 在 `~/.dsh/profiles/desktop` 目录执行依赖链接（如 `pnpm install --offline`，或在 Windows 下使用 `New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-prompt-injector" -Target "<克隆目录>"`）。
4. 完全退出并重启 DeepSeek Harness。

---

## 安全说明

- **仅限本机回环访问**：宿主 HTTP 管理路由（`/prompt-injector/*`）强制校验请求 `Host` 与 `Origin` 必须来自本机回环地址；**请勿将 DSH WebServer 端口直接暴露到公网**。
- **一次性会话令牌鉴权**：每次 Host 启动都会生成 32 字节随机令牌，仅通过 DSH 原生 `webserver/index-inject` 注入受信任页面，所有管理接口均通过 `crypto.timingSafeEqual` 严格校验 `x-prompt-injector-token` 请求头，防止本机其他网页或 `Origin: null` 的沙箱页面跨站读写你的提示词配置。
- **数据隔离与防穿越**：所有提示词与规则集保存在 `$DSH_HOME/prompt-injector/`，规则 ID 经白名单正则校验且单文件限制 256 KB。

---

## 目录结构

```text
dsh-prompt-injector/
├── .github/workflows/test.yml  # GitHub Actions 自动化单元测试
├── package.json                # DSH 0.2.2 双面插件清单（bundle + web client）
├── cordis.patch.yml            # 默认挂载条目配置
├── lib/
│   ├── index.js                # 宿主侧 Cordis 入口（systemPrompt + 按需 webServer + index-inject）
│   ├── store.js                # 持久化存储与规则集管理（原子写 + ID 校验）
│   ├── injector.js             # 三层提示词注入引擎与装配诊断快照
│   ├── http.js                 # 本地回环 + 一次性 Token 鉴权 HTTP API
│   └── client.js               # 浏览器侧 UI 插件（window.__ModuleLoader__ 格式）
├── test/
│   └── plugin.test.mjs         # 全链路自动化单元测试
└── LICENSE                     # MIT License
```

---

## 运行测试

```bash
node --test test/plugin.test.mjs
```
