# FM CLI

> ForgeMeteor CLI — The world's finest AI coding terminal assistant.

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zh-HK.md">繁體中文（港澳）</a> |
  <a href="README.zh-TW.md">繁體中文（台灣）</a>
</p>

---

## Features

- **Card-stream TUI** — built on Ink + React, every AI turn / tool call / diff renders as a composable card. Smoothly scrollable, no flicker.
- **Multi-provider** — DeepSeek, Anthropic, OpenAI-compatible. Switch with `/model`.
- **Plan-mode cards** — todo-list style plan cards inside the conversation, step-by-step progress with strikethrough on done.
- **Permission cards** — every write/exec tool call surfaces a permission card with three options: allow once / always / deny. Granular, never silent.
- **Compact & Relay** — automatic context compression at 70 %; when near the limit a fresh sub-agent is spawned (relay) so long tasks keep going.
- **Whisper sub-agents** — concurrent side agents for parallel research without blocking the main loop.
- **PTY bridge** — real interactive shell inside the TUI for `bash`/`powershell` tools; supports full TUI apps (vim, less, top).
- **MCP marketplace** — discover & install MCP servers from the registry (`/mcp`).
- **Plugin host** — local plugin system with slot-based UI injection (`/plugin`).
- **i18n** — English, 简体中文, 繁體中文（港澳）, 繁體中文（台灣）. Switch live via `/lang` or `/cn`, `/cnhm`, `/cntw`, `/eng`.
- **Sessions** — every session is persisted; resume via `fm --resume` or `/resume`.
- **Memory doc** — long-term project memory the AI reads on every turn (`/memory`).
- **Cost tracking** — real-time balance + per-turn & per-session cost in the status bar.

---

## Install

### Prerequisites

- Node.js ≥ 20 (Node 22 recommended)
- Windows / macOS / Linux

### npm (recommended)

```bash
npm install -g fm-cli
```

### Bun (for development)

```bash
git clone <repo>
cd fm-cli
bun install
bun run dev
```

### One-line installer (curl)

```bash
curl -fsSL https://forgemeteor.dev/install | bash
```

> Windows PowerShell users:
> ```powershell
> irm https://forgemeteor.dev/install.ps1 | iex
> ```

---

## Quick start

```bash
cd your-project
fm
```

Inside the TUI:

| Command | Action |
| --- | --- |
| `/help` | List all commands |
| `/lang` | Show current language + available languages |
| `/cn` `/cnhm` `/cntw` `/eng` | Switch UI language instantly |
| `/model deepseek-v4-pro` | Switch AI model |
| `/explore [path]` | Read-only mode — analyse & advise, never edit |
| `/plan` | Toggle plan mode (AI plans before acting) |
| `/memory` | View/edit the long-term memory doc |
| `/compact` | Compress context now |
| `/resume` | Pick a previous session |
| `/exit` | Save session & exit (Enter to confirm, Esc to cancel) |

Shortcuts:

- `Shift+Enter` — newline in composer
- `↑` / `↓` — recall history / navigate suggestions
- `PageUp` / `PageDown` — scroll card stream
- `Esc` — jump to bottom / close overlay
- `Ctrl+C` twice — abort current AI turn

---

## Configuration

Config lives at `~/.forgemeteor/config.json`:

```json
{
  "provider": "deepseek",
  "model": "deepseek-v4-pro",
  "apiKey": "sk-...",
  "language": "cn"
}
```

The `/config` command opens an in-TUI editor; `/setup` runs the first-time wizard.

---

## Plugin development

Plugins live in `~/.forgemeteor/plugins/<name>/`:

```
my-plugin/
├── plugin.json      # manifest (name, version, slots)
├── index.ts         # entry (default export)
└── README.md
```

`plugin.json`:

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "slots": ["status-bar", "card-stream"]
}
```

See `src/plugin/host.ts` and `src/tui/plugin/slots.tsx` for the host API. Bundled examples are in `src/plugin/bundled/`.

---

## i18n

Four locales ship out of the box:

| Code | Locale |
| --- | --- |
| `cn`   | 简体中文 |
| `cnhm` | 繁體中文（港澳，粤语） |
| `cntw` | 繁體中文（台灣） |
| `eng`  | English |

Switch live:

```
/lang en      # switch to English
/lang         # show current + list
/cn           # quick switch to 简体中文
```

Add a new locale:

1. Create `src/i18n/<code>.ts` exporting `dict: Dictionary` (see `en.ts`).
2. Register it in `src/i18n/index.ts` (`LANGS`, `DICTS`, `LANG_LABELS`, `LANG_COMMANDS`).
3. Done — fallback chain handles missing keys via English.

---

## Development

```bash
bun install
bun run dev          # run via Bun (no build step)
npm run typecheck    # tsc --noEmit
npm test             # vitest run
npm run lint         # biome check
npm run build        # bun build → dist/
```

---

## Project layout

```
bin/                # CLI entry (fm.ts)
src/
  cli/              # serve / remote sub-commands
  commands/         # /slash commands (one file each)
  core/
    agent/          # main loop, relay, whisper, plan, tracer
    context/        # context counter / thresholds
    mcp/            # MCP client + marketplace
    provider/       # provider adapters (anthropic, deepseek, openai)
    pty/            # PTY bridge for interactive shells
    session/        # compaction, run coordinator
    tools/          # tool implementations (bash, edit, file, web, ...)
  i18n/             # i18n framework + dictionaries
  plugin/           # plugin host + bundled plugins
  services/         # business services (agent, lsp, tasks, jam, sleep, ...)
  tui/
    cards/          # card components (Streaming, Tool, Plan, Permission, ...)
    layout/         # Composer, StatusRow, CardStream, overlays
    primitives/     # Card, CardHeader, Spinner, Pill, PandaLogo
    state/          # store + card types
    theme/          # design tokens
  hooks/            # react hooks (useTypeahead, useVirtualScroll, ...)
  db/               # sqlite + drizzle migrations
.github/workflows/  # CI (test / typecheck / publish)
docs/               # architecture & feature guides
tests/              # vitest specs
```

---

## License

[MIT](LICENSE) © ForgeMeteor
