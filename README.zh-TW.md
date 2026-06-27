# FM CLI

> ForgeMeteor CLI — 全世界最好用的 AI 程式終端機助手。

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zh-HK.md">繁體中文（港澳）</a> |
  <a href="README.zh-TW.md">繁體中文（台灣）</a>
</p>

---

## 功能特色

- **卡片串流 TUI** — 以 Ink + React 打造，AI 每一回合、每次工具呼叫、每段 diff 都渲染成可組合的卡片。捲動平順、無閃爍。
- **多模型供應商** — DeepSeek、Anthropic、OpenAI 相容介面。用 `/model` 一鍵切換。
- **計畫卡片** — 如 Claude 的 todo list 般融入對話串流，一步一步推進，完成一條就劃掉一條。
- **權限卡片** — 每次寫檔案/執行指令都會彈出權限卡，三個選項：允許這次 / 永久允許 / 拒絕。粒度可控，絕不靜默執行。
- **壓縮 + 接力** — 上下文到 70% 自動壓縮；接近上限時派生新子 agent（接力），長任務也能持續執行。
- **Whisper 子 agent** — 平行側 agent 做研究/查詢，不阻塞主迴圈。
- **PTY 橋接** — TUI 內嵌真實互動式 shell（bash/powershell），完整支援 vim/less/top 等 TUI 程式。
- **MCP 市集** — 從登錄檔發現並安裝 MCP 伺服器（`/mcp`）。
- **外掛宿主** — 本地外掛系統，支援 UI 插槽注入（`/plugin`）。
- **多語系** — 簡體中文 / 繁體中文（港澳）/ 繁體中文（台灣）/ 英語。`/lang` 或 `/cn` `/cnhm` `/cntw` `/eng` 即時切換。
- **工作階段持久化** — 每個工作階段自動儲存；`fm --resume` 或 `/resume` 還原。
- **記憶文件** — 長期專案記憶，AI 每回合都會讀（`/memory`）。
- **成本追蹤** — 狀態列即時顯示餘額 + 本回合/工作階段成本。

---

## 安裝

### 前置需求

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

> Windows PowerShell 使用者：
> ```powershell
> irm https://forgemeteor.dev/install.ps1 | iex
> ```

---

## 快速開始

```bash
cd 你的專案
fm
```

TUI 內常用指令：

| 指令 | 作用 |
| --- | --- |
| `/help` | 列出所有指令 |
| `/lang` | 檢視目前語言 + 所有可用語言 |
| `/cn` `/cnhm` `/cntw` `/eng` | 一鍵切換介面語言 |
| `/model deepseek-v4-pro` | 切換 AI 模型 |
| `/explore [路徑]` | 唯讀探索模式 — 只分析給意見，不動手改 |
| `/plan` | 切換計畫模式（AI 先列計畫再動手） |
| `/memory` | 檢視/編輯長期記憶文件 |
| `/compact` | 立即壓縮上下文 |
| `/resume` | 選擇歷史工作階段還原 |
| `/exit` | 儲存工作階段並結束（Enter 確認，Esc 取消） |

快捷鍵：

- `Shift+Enter` — 輸入框換行
- `↑` / `↓` — 召回歷史 / 選擇建議
- `PageUp` / `PageDown` — 捲動卡片串流
- `Esc` — 回到底部 / 關閉彈出層
- `Ctrl+C` 連按兩次 — 中止目前 AI 回合

---

## 設定

設定檔位於 `~/.forgemeteor/config.json`：

```json
{
  "provider": "deepseek",
  "model": "deepseek-v4-pro",
  "apiKey": "sk-...",
  "language": "cntw"
}
```

`/config` 指令在 TUI 內開啟設定編輯器；`/setup` 執行首次精靈。

---

## 外掛開發

外掛放在 `~/.forgemeteor/plugins/<名稱>/`：

```
my-plugin/
├── plugin.json      # 清單（名稱、版本、插槽）
├── index.ts         # 進入點（預設匯出）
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

宿主 API 見 `src/plugin/host.ts` 與 `src/tui/plugin/slots.tsx`。內建範例在 `src/plugin/bundled/`。

---

## 多語系

內建四種語言：

| 代碼 | 語言 |
| --- | --- |
| `cn`   | 简体中文 |
| `cnhm` | 繁體中文（港澳，粵語） |
| `cntw` | 繁體中文（台灣） |
| `eng`  | English |

即時切換：

```
/lang en      # 切英文
/lang         # 看目前 + 列出全部
/cntw         # 一鍵切回台灣繁體中文
```

新增語言：

1. 新建 `src/i18n/<代碼>.ts`，匯出 `dict: Dictionary`（參考 `en.ts`）。
2. 在 `src/i18n/index.ts` 註冊（`LANGS`、`DICTS`、`LANG_LABELS`、`LANG_COMMANDS`）。
3. 完成 — 缺失的 key 會自動回退到英文。

---

## 開發

```bash
bun install
bun run dev          # 用 Bun 執行（無需 build）
npm run typecheck    # tsc --noEmit
npm test             # vitest run
npm run lint         # biome check
npm run build        # bun build → dist/
```

---

## 專案結構

```
bin/                # CLI 進入點（fm.ts）
src/
  cli/              # serve / remote 子指令
  commands/         # /斜線指令（每個指令一個檔案）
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
