# FM CLI

> ForgeMeteor CLI — 全世界最好用嘅 AI 寫程式終端機助手。

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zh-HK.md">繁體中文（港澳）</a> |
  <a href="README.zh-TW.md">繁體中文（台灣）</a>
</p>

---

## 功能特色

- **卡片串流 TUI** — 用 Ink + React 整出嚟，AI 每一回合、每次工具呼叫、每段 diff 都渲染成可組合嘅卡片。捲得順、唔閃。
- **多模型供應商** — DeepSeek、Anthropic、OpenAI 相容介面。用 `/model` 一撳即切。
- **計畫卡片** — 似 Claude 嘅 todo list 噉融入對話串流，一步一步搞，搞掂一條就刪走一條。
- **權限卡片** — 每次寫檔案/執行指令都彈張權限卡，三個選擇：畀呢次 / 永遠畀 / 唔畀。粒度控得到，絕唔偷偷靜靜做。
- **壓縮 + 接力** — 上下文到 70% 自動壓縮；就嚟爆嗰陣開個新子 agent（接力），長任務都繼續行得到。
- **Whisper 子 agent** — 平行側 agent 做研究/查嘢，唔阻主迴圈。
- **PTY 橋接** — TUI 入面嵌咗真實互動 shell（bash/powershell），完整支援 vim/less/top 呢啲 TUI 程式。
- **MCP 市集** — 由登錄檔搵到並裝 MCP 伺服器（`/mcp`）。
- **外掛宿主** — 本地外掛系統，支援 UI 插槽注入（`/plugin`）。
- **多語言** — 簡體中文 / 繁體中文（港澳）/ 繁體中文（台灣）/ 英文。`/lang` 或者 `/cn` `/cnhm` `/cntw` `/eng` 即時切。
- **工作階段持久化** — 每個工作階段自動儲低；`fm --resume` 或者 `/resume` 還原。
- **記憶文件** — 長期專案記憶，AI 每回合都會讀（`/memory`）。
- **成本追蹤** — 狀態列即時顯示餘額 + 今回合/工作階段成本。

---

## 安裝

### 事前要求

- Node.js ≥ 20（推薦 Node 22）
- Windows / macOS / Linux

### npm（推薦）

```bash
npm install -g fm-cli
```

### Bun（開發用）

```bash
git clone <repo>
cd fm-cli
bun install
bun run dev
```

### 一鍵安裝（curl）

```bash
curl -fsSL https://forgemeteor.dev/install | bash
```

> Windows PowerShell 用家：
> ```powershell
> irm https://forgemeteor.dev/install.ps1 | iex
> ```

---

## 快速開始

```bash
cd 你個專案
fm
```

TUI 入面常用指令：

| 指令 | 作用 |
| --- | --- |
| `/help` | 列晒所有指令 |
| `/lang` | 睇吓目前語言 + 所有可用語言 |
| `/cn` `/cnhm` `/cntw` `/eng` | 一撳即切介面語言 |
| `/model deepseek-v4-pro` | 切 AI 模型 |
| `/explore [路徑]` | 唯讀探索模式 — 淨係分析畀意見，唔郁手改 |
| `/plan` | 切計畫模式（AI 先列計畫至郁手） |
| `/memory` | 睇/改長期記憶文件 |
| `/compact` | 即刻壓縮上下文 |
| `/resume` | 揀返歷史工作階段還原 |
| `/exit` | 儲低工作階段並結束（Enter 確認，Esc 取消） |

快捷鍵：

- `Shift+Enter` — 輸入框換行
- `↑` / `↓` — 召回歷史 / 揀建議
- `PageUp` / `PageDown` — 捲卡片串流
- `Esc` — 返到底部 / 收埋彈出層
- `Ctrl+C` 連撳兩次 — 中止目前 AI 回合

---

## 設定

設定檔喺 `~/.forgemeteor/config.json`：

```json
{
  "provider": "deepseek",
  "model": "deepseek-v4-pro",
  "apiKey": "sk-...",
  "language": "cnhm"
}
```

`/config` 指令喺 TUI 入面開設定編輯器；`/setup` 行首次精靈。

---

## 外掛開發

外掛擺喺 `~/.forgemeteor/plugins/<名>/`：

```
my-plugin/
├── plugin.json      # 清單（名、版本、插槽）
├── index.ts         # 入口（預設匯出）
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

宿主 API 見 `src/plugin/host.ts` 同 `src/tui/plugin/slots.tsx`。內建範例喺 `src/plugin/bundled/`。

---

## 多語言

內建四種語言：

| 代碼 | 語言 |
| --- | --- |
| `cn`   | 简体中文 |
| `cnhm` | 繁體中文（港澳，粵語） |
| `cntw` | 繁體中文（台灣） |
| `eng`  | English |

即時切：

```
/lang en      # 切英文
/lang         # 睇吓目前 + 列晒
/cnhm         # 一撳即切返港澳粵語
```

加新語言：

1. 開個 `src/i18n/<代碼>.ts`，匯出 `dict: Dictionary`（參考 `en.ts`）。
2. 喺 `src/i18n/index.ts` 註冊（`LANGS`、`DICTS`、`LANG_LABELS`、`LANG_COMMANDS`）。
3. 搞掂 — 缺失嘅 key 會自動回退到英文。

---

## 開發

```bash
bun install
bun run dev          # 用 Bun 行（唔使 build）
npm run typecheck    # tsc --noEmit
npm test             # vitest run
npm run lint         # biome check
npm run build        # bun build → dist/
```

---

## 專案結構

```
bin/                # CLI 入口（fm.ts）
src/
  cli/              # serve / remote 子指令
  commands/         # /斜線指令（每個指令一個檔）
  core/
    agent/          # 主迴圈、接力、whisper、計畫、tracer
    context/        # 上下文計數 / 閾值
    mcp/            # MCP 用戶端 + 市集
    provider/       # 供應商配接器（anthropic、deepseek、openai）
    pty/            # 互動式 shell 橋接
    session/        # 壓縮、執行協調
    tools/          # 工具實作（bash、edit、file、web 等）
  i18n/             # i18n 框架 + 字典
  plugin/           # 外掛宿主 + 內建外掛
  services/         # 業務服務（agent、lsp、tasks、jam、sleep 等）
  tui/
    cards/          # 卡片元件（Streaming、Tool、Plan、Permission 等）
    layout/         # Composer、StatusRow、CardStream、彈出層
    primitives/     # Card、CardHeader、Spinner、Pill、PandaLogo
    state/          # store + 卡片類型
    theme/          # 設計 token
  hooks/            # react hooks（useTypeahead、useVirtualScroll 等）
  db/               # sqlite + drizzle 遷移
.github/workflows/  # CI（test / typecheck / publish）
docs/               # 架構 & 功能文件
tests/              # vitest 測試
```

---

## 授權

[MIT](LICENSE) © ForgeMeteor
