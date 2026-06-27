# Contributing to FM CLI

Thanks for your interest in making FM CLI better. This guide covers the common
paths to contribution and the small set of guardrails we ask everyone to follow.

## What we accept gladly

- **Bug fixes** — reproduce + minimal patch + test.
- **New providers** — adapter in `src/core/provider/builtin/`, register in `registry.ts`.
- **New tools** — implement the tool contract in `src/core/tools/`, register in `index.ts`.
- **New commands** — one file per command in `src/commands/`, register in `index.ts`.
- **i18n locales** — see `src/i18n/`, every locale is welcome.
- **Plugin ecosystem** — bundled example plugins live in `src/plugin/bundled/`.
- **Docs & examples** — README translations, docs/, code comments.

## What needs design review first

- **TUI layout changes** — anything that moves the Composer, StatusRow, or
  CardStream around needs a quick chat with maintainers first.
- **Card visual language** — colors, glyphs, spacing rules in `theme/tokens.ts`.
- **Permission system semantics** — the allow/always/deny state machine is load-bearing.

Open an issue with the `design` label before sending a PR for these.

## Setup

Requirements:

- Node.js ≥ 20 (22 recommended)
- Bun (for `bun run dev`)
- Optional: `node-pty` build toolchain (it ships prebuilt binaries for most platforms)

```bash
git clone https://github.com/forgemeteor/fm-cli.git
cd fm-cli
bun install
bun run dev
```

`bun run dev` runs `bin/fm.ts` directly via Bun — no build step, hot reload on restart.

## Workflow

1. **Branch off `main`.**
2. **Run checks before pushing:**
   ```bash
   npm run typecheck   # tsc --noEmit
   npm test            # vitest run
   npm run lint        # biome check
   ```
3. **Add tests** for new behaviour. We use `vitest`; specs live in `tests/`.
4. **Don't bump the version** in your PR — maintainers cut releases via tags.
5. **Keep PRs focused.** One feature/fix per PR makes review faster.

## Code style

- **Biome** handles formatting & linting. Run `npm run lint:fix` to autofix.
- **TypeScript strict** is on — no `any` unless absolutely necessary; if so,
  add an `// eslint-disable-next-line` style comment explaining why.
- **One command per file** in `src/commands/`. Each file exports a `CommandDef`.
- **Cards are pure** — `src/tui/cards/*.tsx` should not mutate store; emit
  events through props.

## Commit messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(i18n): add Cantonese locale
fix(pty): handle Ctrl+C forwarding on Windows
chore: bump deps
docs: clarify /lang usage
```

## Adding a new locale

1. Copy `src/i18n/en.ts` → `src/i18n/<code>.ts`.
2. Translate every key. Don't leave English behind unless the key literally
   is a brand name like "FM CLI".
3. Register the locale in `src/i18n/index.ts`:
   - Add the code to `LANGS`
   - Import the dict and add it to `DICTS`
   - Add a label to `LANG_LABELS`
   - Add a slash-command name to `LANG_COMMANDS` (must be unique)
4. Optionally add a `lang.switched.<code>` key for the success toast.
5. Update the README language switcher at the top of each `README*.md`.

## Adding a new command

1. Create `src/commands/<name>.ts`.
2. Export a `CommandDef`:
   ```ts
   import type { CommandDef } from './index.ts';

   export const myCommand: CommandDef = {
     name: 'my',
     description: 'does the thing',
     aliases: ['m'],
     handler: async (ctx) => {
       ctx.store?.addSystemCard('hi');
     },
   };
   ```
3. Register in `src/commands/index.ts`.
4. Add a test in `tests/commands/my.test.ts` (mock `ctx`).
5. Add the command to the `/help` output and to the relevant README.

## Adding a new tool

1. Create `src/core/tools/<name>.ts`.
2. Implement the tool contract (see `bash.ts` or `file.ts` for a template).
3. Register in `src/core/tools/index.ts`.
4. Add a permission explanation i18n key: `perm.tool.<name>` in every locale
   (fall back to `perm.tool.default` if you skip — but locale coverage is nicer).
5. Write a test in `tests/tools/<name>.test.ts`.

## Adding a new provider

1. Create `src/core/provider/builtin/<name>.ts`.
2. Implement the `Provider` interface.
3. Register in `src/core/provider/builtin/index.ts` and `registry.ts`.
4. Add an entry to the first-time `/setup` wizard.
5. Document the env vars / config keys in the README.

## Reporting bugs

Open an issue with:

1. **Reproduction steps** (numbered list).
2. **Expected vs actual.**
3. **`fm doctor` output** (sanitised — no API keys).
4. **OS / Node version / FM CLI version** (`fm --version`).
5. **Screenshots or a screen recording** if it's a TUI rendering bug.

## Releases

- Maintainers tag `v<x.y.z>` on `main`.
- The `publish.yml` workflow runs `prepublishOnly` (typecheck + test + build),
  then publishes to npm with provenance, and creates a GitHub Release.

## Code of conduct

Be kind. Disagree about code, not people. We follow the
[Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/).
