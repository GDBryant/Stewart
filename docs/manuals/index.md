# Stewart — User Manual

Cross-IDE AI coding assistant. Shared TypeScript core. VS Code and JetBrains hosts. Configurable channels, agents, roles, and skills.

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Installation](#installation)
3. [First-Run Setup Wizard](#first-run-setup-wizard)
4. [The Golden Path](#the-golden-path)
5. [Channels](#channels)
6. [Agents & Roles](#agents--roles)
7. [Permissions & Bypass Mode](#permissions--bypass-mode)
8. [Images & Attachments](#images--attachments)
9. [Settings & Configuration](#settings--configuration)
10. [Troubleshooting](#troubleshooting)

---

## Quick Start

| IDE | Install Method |
|-----|----------------|
| **VS Code** | `pnpm --filter stewart run package` → Install `hosts/vscode/stewart.vsix` via *Extensions → Install from VSIX* |
| **JetBrains** | `./gradlew buildPlugin` → Install `build/distributions/stewart-<version>.zip` via *Settings → Plugins → Install Plugin from Disk* |

**After install:** Open any project. The Setup Wizard launches automatically (or press `Cmd/Ctrl+Shift+P` → **Stewart: Run Setup**).

---

## Installation

### Prerequisites

- **Node.js 22+** (for VS Code host — bundled in JetBrains plugin)
- **pnpm 9+** (`corepack enable && corepack prepare pnpm@latest --activate`)
- **Git** (for workspace detection)

### VS Code

```bash
# Build from source
cd /path/to/stewart
pnpm install
pnpm -r build
pnpm --filter stewart run package
# -> hosts/vscode/stewart.vsix

# Install
code --install-extension hosts/vscode/stewart.vsix
```

### JetBrains (IntelliJ IDEA, PyCharm, WebStorm, etc.)

```bash
# Build from source
cd /path/to/stewart
pnpm install
pnpm -r build
./gradlew buildPlugin
# -> build/distributions/stewart-<version>.zip

# Install
# Settings → Plugins → ⚙️ → Install Plugin from Disk → select the .zip
```

**Bundled Node (offline/locked-down networks):**
Download a per-OS zip (`stewart-<version>-<os>-<arch>.zip`) from releases — includes Node 22. Or set `STEWART_NODE` to a Node 22+ binary path.

---

## First-Run Setup Wizard

The wizard runs automatically when no channels/agents exist. You can reopen it anytime: **Settings → Run Setup**.

### Step Overview

| Step | Purpose |
|------|---------|
| **Welcome** | Overview, link to docs |
| **Channels** | Add/remove LLM providers (Ollama, OpenAI, OpenRouter, LM Studio, custom OpenAI-compatible, Claude CLI) |
| **Discover** | Probe each channel → list available models + capabilities (tools, vision, reasoning, perf) |
| **Evaluator** | Pick an evaluator model (rules-based or AI) to score model fitness for each role |
| **Deep thinking** | Configure fallback/escalation chains for complex tasks |
| **Review** | See the generated `agents.yaml` + `roles.yaml` before writing |
| **Done** | Files written, wizard closes |

### Channel Presets

| Preset | Type | Default URL | API Key |
|--------|------|-------------|---------|
| Ollama (local) | `ollama` | `http://localhost:11434` | No |
| OpenAI | `openai-compatible` | `https://api.openai.com/v1` | Yes |
| OpenRouter | `openai-compatible` | `https://openrouter.ai/api/v1` | Yes |
| LM Studio (local) | `openai-compatible` | `http://localhost:1234/v1` | Usually no |
| Other OpenAI-compatible | `openai-compatible` | *(enter yours)* | Yes |
| Claude CLI | `claude-cli` | — | No (uses logged-in `claude` CLI) |

**Adding a channel:** Enter details → **Test** (connectivity + `listModels`) → **Add** (writes to `channels.yaml` immediately for probing). Closing the wizard without **Review → Done** rolls back `channels.yaml` and deletes session secrets.

### Discover (Probing)

Each added channel is probed:
- **Connectivity** — test request + `listModels`
- **Capabilities** — one `probeCaps` call on the first model (OpenAI-compatible only): detects `tools`, `vision`, `reasoning` (field name + effectiveness), `perf` (TTFT, tok/s, tool reliability, JSON/edit success)
- **Results** — shown as badges: `tools`, `vision`, `reasoning`, `4k ctx`, `45 tok/s`, `ttft 0.8s`, `tool 2/3`, `edit ok`, `json ok`

Probe results are **in-memory per project** (lost on IDE restart — re-probe runs automatically).

### Evaluator

Two modes:
- **Rules (default)** — deterministic scoring: prefers models with tools, vision, reasoning; penalizes cost; respects your speed/cost/quality sliders
- **AI** — picks an evaluator model (from probed pairs) to rank candidates via a structured prompt

You can **exclude channels** (untick on Channels step) — they're filtered out at discovery/benchmark/researcher time.

### Deep Thinking (Fallback Chains)

For each role, pick a **fallback** (secondary agent) used when the primary fails or escalates. Options:
- **None** — no fallback
- **Specific model** — pick any probed `channel:model`
- **Escalate to lead** — route to the `lead` role's agent

The `lead` role is the planner; it has no fallback.

### Review & Apply

Review shows:
- Generated `agents.yaml` (each agent = channel + model + optional `costs: true`)
- Generated `roles.yaml` (role → primary agent + optional secondary)
- **Cost badges** — `$` on agents/roles that use priced providers (OpenAI, OpenRouter, Claude CLI)

Click **Apply** to write both files and close the wizard.

---

## The Golden Path

The recommended daily workflow:

```
1. Open project → Stewart panel opens (webview)
2. If first run → complete Setup Wizard
3. Chat: ask a question, paste code, drop an image
4. Lead agent plans → delegates to specialized roles (coder, researcher, reviewer, etc.)
5. Tools run (read, write, search, terminal, etc.) — permission prompts unless Bypass is ON
6. Result appears in chat; history persisted per project
```

### Key UI Elements

| Element | Location | Purpose |
|---------|----------|---------|
| **Chat bar** | Bottom | Input, image attach (📎), `/slash` commands, Bypass toggle |
| **New chat / History** | Top-left | Session management |
| **Settings** | Top-right (gear) | Channels, agents, roles, permissions, business policy, debug logging |
| **Model selector** | Chat bar (when multiple agents) | Quick-switch active agent for lead role |

### Slash Commands

Type `/` in chat for:
- `/help` — list commands
- `/init` — re-run setup wizard
- `/clear` — clear current chat
- `/image <path>` — attach image from filesystem
- Custom commands via skills

---

## Channels

Channels = LLM providers. Stored in `channels.yaml` (user layer).

### Managing Channels

**Settings → Channels** — add, edit, test, remove.

| Field | Description |
|-------|-------------|
| **Id** | Unique key (e.g., `my-ollama`) |
| **Type** | `ollama`, `openai-compatible`, `claude-cli` |
| **Base URL** | API endpoint (must end in `/v1` for OpenAI-compatible) |
| **API Key** | Stored encrypted in OS keychain (SecretStorage) |
| **Extra models** | Comma-separated model IDs to add beyond `listModels` |
| **Costs** | `true` = priced provider (shows `$` badge) |

**Test button:** Runs connectivity + `listModels` + `probeCaps` (OpenAI-compatible). Shows models + capability badges.

### Channel-Specific Notes

- **Ollama:** Must be running (`ollama serve`). Pull models first: `ollama pull qwen3` / `ollama pull qwen2.5-coder`.
- **LM Studio:** Start *Local Server* in LM Studio UI before testing.
- **Claude CLI:** Requires `claude` CLI installed and logged in (`claude auth login`). No key needed. Uses streaming JSON protocol.
- **Custom OpenAI-compatible:** Any server speaking the OpenAI API (vLLM, TGI, LocalAI, etc.). URL must end in `/v1`.

---

## Agents & Roles

### Agents

Agents = concrete model instances (channel + model + settings). Stored in `agents.yaml`.

| Field | Description |
|-------|-------------|
| **Id** | Unique (e.g., `ollama-qwen3`) |
| **Channel** | Ref to `channels.yaml` id |
| **Model** | Model ID from that channel |
| **Costs** | `true` if usage is billed |
| **Reasoning** | `{ suggest: "field", control: "field" }` — from probe or manual |

### Roles

Roles = logical slots in the delegation graph. Stored in `roles.yaml`.

| Role | Purpose | Default Agent |
|------|---------|---------------|
| **lead** | Planner, delegates to others | Required |
| **coder** | Code edits, file writes | Required |
| **researcher** | Search, read, context gathering | Optional |
| **reviewer** | Code review, lint, typecheck | Optional |
| **architect** | High-level design, ADRs | Optional |
| **debugger** | Test runs, failure analysis | Optional |
| **documenter** | Docs, comments, changelogs | Optional |
| **task** | Generic child runner (delegate tool) | Optional |

**Secondary (fallback) agent:** Per role, optional. Used on failure/escalation. If primary is removed, secondary promotes.

### Editing

**Settings → Agents / Roles** — full CRUD. Changes trigger **cascade**:
- Remove channel → drops its agents → unbinds roles → secondary promotes or role unbinds
- Rename agent → updates role bindings
- All cascades are staged; **Apply** writes `agents.yaml` + `roles.yaml` + reloads core

---

## Permissions & Bypass Mode

Tools that mutate state (write, terminal, delete, etc.) prompt for approval.

### Bypass Toggle

**Chat bar** — **Bypass is OFF/ON** (red when ON).

| Mode | Behavior |
|------|----------|
| **OFF** (default) | Every mutating tool call prompts: *Allow / Allow always / Deny* |
| **ON** | Auto-approves all prompts. **Role policy still applies** (read-only role cannot write). No grants recorded. |

**RPC:** `permissions.bypass {projectId, on?}` → `{on}`

### Grant Persistence

- **Project-scoped** — stored in `.stewart/permissions.json` per project
- **Categories:** `read`, `write`, `terminal`, `delete`, `net`, `shell`, `browser`, `mcp`
- **Effective rule:** `allow` > `deny` > `prompt` (most specific wins)
- **Revoke:** Settings → Permissions → click ✕ on any grant

---

## Images & Attachments

### Supported Inputs

| Method | Description |
|--------|-------------|
| **Paste** | `Cmd/Ctrl+V` — clipboard image (PNG/JPEG/WebP/GIF) |
| **Drag & drop** | Image file onto chat area |
| **Attach button** | 📎 — file picker |
| **Slash command** | `/image <path>` — relative or absolute path |

### Provider Support

| Provider | Vision Models | Notes |
|----------|---------------|-------|
| **Ollama** | `llava`, `bakllava`, `moondream`, etc. | Pull vision model first |
| **OpenAI** | `gpt-4o`, `gpt-4o-mini`, `gpt-4-turbo` | Native |
| **OpenRouter** | Many (filter by "vision") | One key |
| **Claude CLI** | `claude-3.5-sonnet`, `claude-3-opus` | Via CLI streaming JSON |
| **LM Studio / custom** | Any loaded vision model | Must advertise `vision` capability |

**Non-vision model + image** → blocked with status message.

### Persistence

- Thumbnails stored in `history/<projectHash>-images/`
- Survive IDE restart (reappear in chat history)
- Max size: 10 MB (configurable via `imageMaxBytes` in settings)

---

## Settings & Configuration

### Config Files (User Layer)

| File | Purpose | Location |
|------|---------|----------|
| `channels.yaml` | LLM providers | `.stewart/channels.yaml` |
| `agents.yaml` | Channel+model combos | `.stewart/agents.yaml` |
| `roles.yaml` | Role → agent bindings | `.stewart/roles.yaml` |
| `permissions.json` | Tool grants | `.stewart/permissions.json` |
| `settings.json` | UI prefs, business policy, debug | `.stewart/settings.json` |

**Project layer** (`.stewart/` in workspace) overrides **user layer** (`~/.config/stewart/` or `%APPDATA%\stewart\`).

### Key Settings

| Setting | Description |
|---------|-------------|
| `businessPolicy` | Regex patterns to redact from prompts/results (per channel: Inherit/On/Off) |
| `imageMaxBytes` | Max image upload size (default 10 MB) |
| `debugLogging` | `off` / `errors` / `verbose` — writes to `idea.log` (JetBrains) or Output panel (VS Code) |
| `costsWarning` | Show `$` badge on priced agents/roles |
| `probeCache` | TTL for probe results (default: session-only) |

### Debug Logging

**Settings → Debug Logging** — choose level. Logs include:
- RPC request/response (redacted)
- Tool calls + permissions decisions
- Probe results
- Image processing

**Redaction:** API keys, tokens, `Authorization` headers, business policy matches are stripped.

---

## Troubleshooting

### Wizard Won't Open

- **Cmd/Ctrl+Shift+P** → **Stewart: Run Setup**
- Check **Output → Stewart** for errors
- Delete `.stewart/` in workspace to force fresh wizard

### Channel Test Fails

| Error | Fix |
|-------|-----|
| `ECONNREFUSED` | Is the server running? (Ollama: `ollama serve`; LM Studio: start Local Server) |
| `401/403` | Invalid API key. Re-enter in Settings → Channels |
| `404` | Wrong base URL. OpenAI-compatible must end in `/v1` |
| `No models` | Pull models first (`ollama pull <model>`) or check server logs |

### No Models Listed After Probe

- OpenAI-compatible: probe runs `probeCaps` on first model only. Other models inherit capabilities from that probe.
- Ollama/Claude CLI: capabilities from `listModels` metadata or static defaults.

### Bypass Mode Not Working

- Check role policy: read-only roles **never** write, even in bypass
- Verify `Permissions.setBypass(true)` in console (VS Code: DevTools → Console; JetBrains: `idea.log`)

### Image Not Sending

- File > 10 MB? Check `imageMaxBytes` in settings
- Non-vision model selected? Switch to a vision-capable agent (shows `vision` badge)
- Wayland (Linux): clipboard may need `wl-copy` / `wl-paste` tools installed

### JetBrains: Sidecar Won't Start

- **Logs:** `idea.log` → search `sidecar` / `StewartPanel`
- **Node not found:** Install Node 22+ or use bundled Node zip
- **Port conflict:** Sidecar uses random port; check firewall/antivirus
- **JCEF errors (2026.3+):** Plugin depends on `com.intellij.modules.jcef` — ensure IDE is 2026.1+

### VS Code: Webview Blank / Console Errors

- **Output → Stewart** → check for esbuild bundle errors
- **DevTools:** Right-click webview → **Open DevTools** → Console tab
- **Rebuild:** `pnpm -r build && pnpm --filter stewart run package`

---

## Advanced

### Skills

Skills = reusable prompt + tool bundles. Loaded from `.stewart/skills/` or built-in (`packages/skills/`). See `docs/ai_docs/ARCHITECTURE_NOW.md` §3.

### Business Policy (Redaction)

Settings → Security → Business Policy. Regex patterns applied to:
- User messages (before sending)
- Assistant messages (before rendering)
- Tool results (before returning to model)

Per-channel override: **Inherit / On / Off**. "Apply to all channels" clears overrides.

### Model Capabilities (Probe Details)

| Capability | Meaning |
|------------|---------|
| `tools` | Supports function/tool calling |
| `vision` | Accepts image inputs |
| `reasoning` | Has reasoning field (e.g., `reasoning_content`, `thinking`) — probe tests effectiveness |
| `imageGen` | Can generate images |
| `contextTokens` | Context window (e.g., `128k`) |
| `perf` | Benchmarks: TTFT, tok/s, tool reliability, JSON/edit success |

---

## Resources

- **Architecture (as-built):** `docs/ai_docs/ARCHITECTURE_NOW.md`
- **Setup Wizard Details:** `docs/ai_docs/SETUP.md`
- **Compatibility Matrix:** `docs/ai_docs/COMPATIBILITY.md`
- **Permissions Deep Dive:** `docs/ai_docs/PERMISSIONS.md`
- **Images Deep Dive:** `docs/ai_docs/IMAGES.md`
- **Debug Logging:** `docs/ai_docs/DEBUG_LOGGING.md`
- **Releasing:** `docs/ai_docs/RELEASING.md`
- **Progress/Milestones:** `docs/ai_docs/PROGRESS.md`

---

## Version

Manual corresponds to **Stewart v3.1.2** (2026-12-01). See `docs/ai_docs/ARCHITECTURE_NOW.md` for current code state.