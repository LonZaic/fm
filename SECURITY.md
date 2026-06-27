# Security

## Threat Model

### Overview

FM CLI is an AI-powered coding terminal assistant that runs locally on your
machine. It provides an agent system with access to powerful tools including
shell execution, file operations, web access, and a PTY bridge for interactive
sessions.

### No Sandbox

FM CLI does **not** sandbox the agent. The permission system exists as a UX
feature to help users stay aware of what actions the agent is taking — it
prompts for confirmation before executing commands, writing files, etc. It is
**not** a security isolation boundary.

If you need true isolation, run FM CLI inside a Docker container or VM:

```bash
docker run --rm -it -v "$PWD:/work" -w /work node:22 bash
# inside the container:
npm install -g fm-cli
fm
```

### Permission System

Every write/exec tool call surfaces a `PermissionCard` with three options:

- **Allow (once)** — approve this single call; the next one will ask again.
- **Always allow** — record this tool+pattern as permanently approved. Future
  calls of the same shape run without prompting. This list is stored locally
  and can be reviewed/cleared via `/config`.
- **Deny** — block; the agent will try a different approach.

The permission store is per-user, not per-project. If you "always allow" a
pattern, it applies everywhere until you clear it.

### Server Mode (`fm serve`)

Server mode is **opt-in only**. When enabled:

- It listens on `127.0.0.1:7777` by default (loopback, not exposed).
- Set `FM_SERVER_TOKEN` to require `Authorization: Bearer <token>` on every
  request. Without this, the server runs unauthenticated (with a warning).
- It is the end user's responsibility to secure the server — any
  functionality it provides when opted in is not a vulnerability.

### Remote Mode (`fm --remote=<url>`)

Remote mode connects the TUI to a remote FM CLI server. The URL is treated as
fully trusted: every message, file path, and tool call flows through it. Only
point `--remote` at servers you operate yourself.

### API Keys

API keys for LLM providers are stored in `~/.forgemeteor/config.json` with
filesystem permissions `0600` on Unix. They are never written to logs, never
sent to any endpoint other than the configured provider, and never included in
session snapshots that get shared via `/share` (those are redacted).

### Out of Scope

| Category | Rationale |
| --- | --- |
| **Agent-caused file changes after user approves** | The permission card is the trust boundary; once you approve, the action is yours |
| **Server access when opted-in** | If you enable `fm serve`, API access is expected behaviour |
| **Sandbox escapes** | The permission system is not a sandbox (see above) |
| **LLM provider data handling** | Data sent to your configured LLM provider is governed by their policies |
| **MCP server behaviour** | External MCP servers you configure are outside our trust boundary |
| **Plugin behaviour** | Plugins execute with full user privileges — only install plugins you trust |
| **Malicious config files** | Users control their own config; modifying it is not an attack vector |
| **PTY bridge session contents** | What you run inside the PTY is your responsibility |

---

# Reporting Security Issues

We appreciate your efforts to responsibly disclose your findings, and will
make every effort to acknowledge your contributions.

To report a security issue, please use the GitHub Security Advisory
["Report a Vulnerability"](https://github.com/forgemeteor/fm-cli/security/advisories/new)
tab.

The team will send a response indicating the next steps in handling your
report. After the initial reply to your report, the security team will keep
you informed of the progress towards a fix and full announcement, and may ask
for additional information or guidance.

## What to include

- Affected version (`fm --version`)
- OS / Node version
- Reproduction steps (numbered)
- Whether you can reproduce with all plugins disabled
- Whether `fm serve` / `--remote` is involved
- Any relevant logs from `~/.forgemeteor/logs/` (sanitised — no API keys)

## Escalation

If you do not receive an acknowledgement of your report within 7 business
days, you may send an email to `security@forgemeteor.dev`.

## We do not accept AI-generated security reports

We receive a large number of these and do not have the resources to review
them all. If you submit one that is clearly LLM-generated without manual
verification, it will be closed automatically.
