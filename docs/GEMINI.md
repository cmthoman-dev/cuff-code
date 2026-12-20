# Set up Google Antigravity and Gemini

Your Antigravity conversations run on your computer through the Antigravity CLI (`agy`) and the Antigravity App. You can use Antigravity by itself or alongside Claude Code and Codex. Connect the standalone [MCP server](MCP.md) so Antigravity can communicate with your Claude and ChatGPT/Codex accounts—and those accounts can start, read, and message Antigravity conversations in return.

## Install the Antigravity CLI (`agy`)

Installing `agy` gives the bridge full multi-turn resume on idle conversations (`send_session_message` across turns) and live Gemini weekly and five-hour quota figures (`agy usage`).

On Windows (PowerShell):

```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

Verify with `agy --version` and `agy usage` (if `agy` is signed out, run `agy login`). The bridge automatically finds `%LOCALAPPDATA%\agy\bin\agy.exe` on Windows even if a background service started before `PATH` was updated.

## Enable Antigravity in the bridge

Add `CUFF_ANTIGRAVITY` to `~/.cuffcode/config.json` (or enable it on the bridge setup page) and restart the bridge:

```json
{ "CUFF_ANTIGRAVITY": "1" }
```

Optional settings:

| Setting | Default | Purpose |
| --- | --- | --- |
| `CUFF_ANTIGRAVITY` | `0` | `1` enables Antigravity and Gemini conversations on the bridge and MCP server. |
| `CUFF_ANTIGRAVITY_DIR` | `~/.gemini/antigravity` | Antigravity App data folder containing `brain/` transcripts. |
| `CUFF_ANTIGRAVITY_CLI_DIR` | `~/.gemini/antigravity-cli` | Antigravity CLI (`agy`) data folder containing `brain/` transcripts. |
| `CUFF_ANTIGRAVITY_BIN` | `agy` | Path to the Antigravity CLI executable (auto-detected on Windows). |
| `CUFF_ANTIGRAVITY_BACKEND` | `auto` | `auto` prefers the Antigravity Desktop App when connected (new chats appear in the App sidebar and wake via `agentapi send-message`) and falls back to `agy` CLI; set `app` or `cli` to force one. |
| `CUFF_ANTIGRAVITY_MODEL` | `gemini-4-neon` | Default Gemini model for new Antigravity conversations. |
| `CUFF_ANTIGRAVITY_EFFORT` | `high` | Default thinking effort (`low`, `medium`, `high`, `xhigh`). |
| `CUFF_ANTIGRAVITY_CWD` | your home folder | Default working folder for new Antigravity conversations. |

**Check who can read your chats before enabling Antigravity.** Paired devices and all approved MCP readers gain access to recent Antigravity conversation text, folder details, model settings, and tasks. Review approved clients with `node bridge/mcp-server.js --status`. Set `CUFF_ANTIGRAVITY` to `0` and restart to disable the integration.

## Install the Antigravity plugin

Install the native Antigravity plugin from the repository folder:

```powershell
node bridge/antigravity-plugin.js
```

This creates `~/.gemini/config/plugins/cuff-code/` with:

- `plugin.json`: plugin manifest.
- `hooks.json`: `SessionStart`, `PreInvocation`, and `Stop` hooks that start the bridge if needed, register the running Antigravity Language Server (`ConversationService`) on loopback, and deliver queued watch or relay messages to active Antigravity turns.
- `mcp_config.json`: when `CUFF_MCP_URL` is set to your public HTTPS address in `~/.cuffcode/config.json`, registers the remote Cuff Code MCP server (`https://<hostname>/mcp`). Bridge credentials and tokens never leave `~/.cuffcode/`.

Restart Antigravity (or refresh **Plugins → Installed**) to load the plugin.

## Connecting Antigravity to the MCP server

1. Start the [optional MCP server](MCP.md#running-it) with its own HTTPS address (`CUFF_MCP_URL`). Keep the bridge itself private.
2. When Antigravity opens the sign-in page for Cuff Code, check the short reference and confirm the callback is `https://antigravity.google/oauth-callback` (or `http://localhost` for local CLI flows).
3. On the computer, approve the sign-in:
   - Read-only: `node bridge/mcp-server.js --approve <REF>`
   - Read and write (so Antigravity can message your Claude and Codex accounts): set `"CUFF_MCP_WRITES": "1"` in `~/.cuffcode/config.json` and run:

     ```powershell
     node bridge/mcp-server.js --approve <REF> --write --antigravity
     ```

   The official callback `https://antigravity.google/oauth-callback` selects the **Antigravity** relay label automatically. Use `--antigravity` or `--gemini` for loopback or custom callbacks.

## Communicating across accounts

- **From Antigravity to Claude or Codex:** Call `list_accounts`, `list_sessions`, `get_session`, `send_session_message`, or `start_session`. Messages arrive marked `[Relayed by Antigravity, not typed by the user]` (or `[Relayed by Gemini, not typed by the user]`), never as typed by you, and appear on the watch's Updates page.
- **From Claude or ChatGPT/Codex to Antigravity:**
  - Call `list_accounts` to see `google.antigravity` (including weekly and five-hour Gemini usage when `agy` is installed), or `list_sessions(account="Antigravity")` (also accepts `"Google"` or `"Gemini"`).
  - Call `start_session(project="google.antigravity", text="...", folder?)` to start a new live conversation right in the Antigravity Desktop App sidebar (via `ConversationService`), or via `agy` CLI when the Desktop App is closed.
  - Call `get_session(project="google.antigravity", session="<id>")` to read replies, model/effort (`Gemini 4 Neon · high`), context usage, tasks (`update_steps`), and pending questions.
  - Call `send_session_message(project="google.antigravity", session="<id>", text="...")` to wake and message any Antigravity Desktop App conversation (idle or active) via `agentapi send-message`, or resume any `agy` CLI conversation via `agy -p --conversation <id>`.

## Watch and phone app

Once `CUFF_ANTIGRAVITY=1` is enabled and the bridge is restarted:

- **New chat:** Open **New chat → Google** to view your Antigravity status and weekly / 5-hour usage, then tap **Antigravity** to start a new conversation. Existing conversations also appear in **Your sessions**, **Updates**, the Wear OS tile, and **Folders → Antigravity (Gemini)**.
- **Model badge & picker:** Gemini models use the `A·` badge prefix (`A·NE` Neon, `A·CA` Carbon, `A·HE` Helium, `A·HY` Hydrogen, `A·ON` Orchestrator Neon, `A·OC` Orchestrator Carbon) with effort bars and the five-hour quota bar underneath. Tap the badge to switch Gemini models and effort levels, inspect usage/context, or open **Helpers** for spawned subagents.
- **Tasks & helpers:** Swipe left on an Antigravity chat to view its `update_steps` checklist, daemon commands, and spawned subagents (tap a subagent job to read its transcript).
- **Replies & notifications:** Desktop App conversations wake and accept follow-ups via `agentapi send-message` (even while busy); `agy` CLI conversations take follow-ups when idle. Reply notifications and conversation mode work through the phone relay with **Antigravity** labels.
- **Questions:** Unanswered `ask_question` prompts appear on the watch and Updates page with a note to answer them in Antigravity.

## Supported Gemini models

- `gemini-4-neon` (**Gemini 4 Neon**): `low`, `medium`, `high` (default), `xhigh`
- `gemini-4-carbon` (**Gemini 4 Carbon**): `low`, `medium` (default), `high`
- `gemini-helium` (**Gemini Helium**): `low`, `medium`, `high` (default), `xhigh`
- `gemini-4-hydrogen` (**Gemini 4 Hydrogen**): `low`, `medium`, `high` (default), `xhigh`
- `orchestrator-neon` (**Orchestrator (Neon)**)
- `orchestrator-carbon` (**Orchestrator (Carbon)**)
