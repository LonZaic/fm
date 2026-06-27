# FM CLI

> ForgeMeteor CLI — 全世界最好的 AI 编程终端助手。

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zh-HK.md">繁體中文（港澳）</a> |
  <a href="README.zh-TW.md">繁體中文（台灣）</a>
</p>

---

## 功能特性

- **卡片流 TUI** — 基于 Ink + React 构建，AI 每一轮对话、每次工具调用、每段 diff 都渲染成可组合的卡片。滚动顺滑、无闪烁。
- **多模型供应商** — DeepSeek、Anthropic、OpenAI 兼容接口。用 `/model` 一键切换。
- **计划卡片** — 像 Claude 的 todo list 一样融入对话流，一步一步推进，做完一条划掉一条。
- **权限卡片** — 每次写文件/执行命令都弹出权限卡，三选项：允许这次 / 永久允许 / 拒绝。粒度可控，绝不静默执行。
- **压缩 + 接力** — 上下文到 70% 自动压缩；接近上限时派生新子 agent（接力），长任务也能持续跑下去。
- **Whisper 子 agent** — 并行侧 agent 做研究/查询，不阻塞主循环。
- **PTY 桥接** — TUI 内嵌真实交互式 shell（bash/powershell），完整支持 vim/less/top 等 TUI 程序。
- **MCP 市场** — 从注册表发现并安装 MCP 服务器（`/mcp`）。
- **插件宿主** — 本地插件系统，支持 UI 插槽注入（`/plugin`）。
- **多语言** — 简体中文 / 繁体中文（港澳）/ 繁体中文（台灣）/ 英语。`/lang` 或 `/cn` `/cnhm` `/cntw` `/eng` 实时切换。
- **会话持久化** — 每个会话自动保存；`fm --resume` 或 `/resume` 恢复。
- **记忆文档** — 长期项目记忆，AI 每轮都会读（`/memory`）。
- **成本追踪** — 状态栏实时显示余额 + 本轮/会话成本。

---

## 安装

### 前置要求

- Node.js ≥ 20（推荐 Node 22）
- Windows / macOS / Linux

### npm（推荐）

```bash
npm install -g fm-cli
```

### Bun（开发用）

```bash
git clone <repo>
cd fm-cli
bun install
bun run dev
```

### 一键安装（curl）

```bash
curl -fsSL https://forgemeteor.dev/install | bash
```

> Windows PowerShell 用户：
> ```powershell
> irm https://forgemeteor.dev/install.ps1 | iex
> ```

---

## 快速开始

```bash
cd 你的项目
fm
```

TUI 内常用命令：

| 命令 | 作用 |
| --- | --- |
| `/help` | 列出所有命令 |
| `/lang` | 查看当前语言 + 所有可用语言 |
| `/cn` `/cnhm` `/cntw` `/eng` | 一键切换界面语言 |
| `/model deepseek-v4-pro` | 切换 AI 模型 |
| `/explore [路径]` | 只读探索模式 — 只分析给意见，不动手改 |
| `/plan` | 切换计划模式（AI 先列计划再动手） |
| `/memory` | 查看/编辑长期记忆文档 |
| `/compact` | 立即压缩上下文 |
| `/resume` | 选择历史会话恢复 |
| `/exit` | 保存会话并退出（Enter 确认，Esc 取消） |

快捷键：

- `Shift+Enter` — 输入框换行
- `↑` / `↓` — 召回历史 / 选择建议
- `PageUp` / `PageDown` — 滚动卡片流
- `Esc` — 回到底部 / 关闭弹层
- `Ctrl+C` 连按两次 — 中止当前 AI 回合

---

## 配置

配置文件位于 `~/.forgemeteor/config.json`：

```json
{
  "provider": "deepseek",
  "model": "deepseek-v4-pro",
  "apiKey": "sk-...",
  "language": "cn"
}
```

`/config` 命令在 TUI 内打开配置编辑器；`/setup` 运行首次向导。

---

## 插件开发

插件放在 `~/.forgemeteor/plugins/<名字>/`：

```
my-plugin/
├── plugin.json      # 清单（名字、版本、插槽）
├── index.ts         # 入口（默认导出）
└── README.md
```

`plugin.json`：

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "slots": ["status-bar", "card-stream"]
}
```

宿主 API 见 `src/plugin/host.ts` 与 `src/tui/plugin/slots.tsx`。内置示例在 `src/plugin/bundled/`。

---

## 多语言

内置四种语言：

| 代码 | 语言 |
| --- | --- |
| `cn`   | 简体中文 |
| `cnhm` | 繁體中文（港澳，粤语） |
| `cntw` | 繁體中文（台灣） |
| `eng`  | English |

实时切换：

```
/lang en      # 切英文
/lang         # 看当前 + 列出全部
/cn           # 一键切回简体中文
```

新增语言：

1. 新建 `src/i18n/<代码>.ts`，导出 `dict: Dictionary`（参考 `en.ts`）。
2. 在 `src/i18n/index.ts` 注册（`LANGS`、`DICTS`、`LANG_LABELS`、`LANG_COMMANDS`）。
3. 完成 — 缺失的 key 会自动回退到英文。

---

## 开发

```bash
bun install
bun run dev          # 用 Bun 跑（无需 build）
npm run typecheck    # tsc --noEmit
npm test             # vitest run
npm run lint         # biome check
npm run build        # bun build → dist/
```

---

## 项目结构

```
bin/                # CLI 入口（fm.ts）
src/
  cli/              # serve / remote 子命令
  commands/         # /斜杠命令（每个命令一个文件）
  core/
    agent/          # 主循环、接力、whisper、计划、tracer
    context/        # 上下文计数 / 阈值
    mcp/            # MCP 客户端 + 市场
    provider/       # 供应商适配器（anthropic、deepseek、openai）
    pty/            # 交互式 shell 桥接
    session/        # 压缩、运行协调
    tools/          # 工具实现（bash、edit、file、web 等）
  i18n/             # i18n 框架 + 词典
  plugin/           # 插件宿主 + 内置插件
  services/         # 业务服务（agent、lsp、tasks、jam、sleep 等）
  tui/
    cards/          # 卡片组件（Streaming、Tool、Plan、Permission 等）
    layout/         # Composer、StatusRow、CardStream、弹层
    primitives/     # Card、CardHeader、Spinner、Pill、PandaLogo
    state/          # store + 卡片类型
    theme/          # 设计 token
  hooks/            # react hooks（useTypeahead、useVirtualScroll 等）
  db/               # sqlite + drizzle 迁移
.github/workflows/  # CI（test / typecheck / publish）
docs/               # 架构 & 功能文档
tests/              # vitest 测试
```

---

## 许可证

[MIT](LICENSE) © ForgeMeteor
