# Set up Codex

Your Codex sessions run on your computer through the Codex CLI. You can use Codex by itself
or alongside Claude Code. You only need the optional [MCP server](MCP.md) if you want another
client, such as ChatGPT, to read sessions or relay messages.

## First install

1. Install the [Codex CLI](https://developers.openai.com/codex/cli/) on the computer that
   runs the bridge. Run `codex --version` to check the installation. If you’re signed out,
   run `codex login`. On Windows, the bridge needs the native `codex.exe`. If it’s missing
   from `PATH`, set `CUFF_CODEX_BIN` to its full path.
2. Follow the [setup guide](SETUP.md#quick-start). On Windows, choose **Codex only** or
   **Claude and Codex**. If you’re installing from the command line, use the flags below.
3. [Pair your watch](SETUP.md#pair-the-watch-no-adb), then tap **New chat → OpenAI**.
   If your account is missing, check the Codex sign-in on the bridge setup page.

| Installer | Codex only | Claude and Codex |
| --- | --- | --- |
| Windows (`install.ps1`) | `-Provider Codex` | `-Provider Both` |
| macOS or Linux (`install.sh`) | `--provider codex` | `--provider both` |

**Who can see your chats?** Enabling Codex shares your local Codex history with paired
watches and all approved MCP readers. MCP and command approvals from the watch are separate
options, both off by default. Choosing Claude alone hides Codex chats without deleting them.

## Start the bridge automatically

For access before you open a chat, choose **Start the bridge when you sign in to Windows** or pass `-StartAtSignIn`. This works with either provider.

To start the bridge with a local Codex chat, choose the Codex plugin during setup or pass `-CodexPlugin` on Windows or `--codex-plugin` on macOS and Linux. This requires a CLI with `codex plugin add`. Open `/hooks` in Codex, review the Cuff Code **SessionStart** command, and trust it if you want it to run. Start or resume a chat to try it.

When you start or resume a local chat, the plugin starts the bridge if needed and
asks it to check your default Codex profile. If Codex has disconnected, the bridge
tries again after about ten seconds. On Windows, it can find the new executable after
a Microsoft Store update. A custom CLI path still takes precedence. The bridge leaves
Claude sessions running and never resends a message during recovery.

If you installed the plugin before this check was added, rerun the installer with
the Codex plugin selected to refresh the launcher.

The plugin leaves an existing bridge running. It doesn't grant command approvals or forward prompts from unrelated desktop sessions. Watch notifications and approval requests for bridge-started turns use the bridge's existing Codex connection. You can use both startup options together.

To remove the plugin, run these commands before deleting the bridge folder.

```sh
codex plugin remove cuff-code@cuff-code-local
codex plugin marketplace remove cuff-code-local
```

## ChatGPT as an MCP client

1. Start the [optional MCP server](MCP.md#running-it) with its own HTTPS address. Keep the bridge itself private.
2. In ChatGPT, add an MCP app with the URL `https://<hostname>/mcp`, OAuth and dynamic client registration. Choose the public client flow with PKCE. The server accepts [OpenAI's stable callback](https://developers.openai.com/apps-sdk/build/auth/) `https://chatgpt.com/connector_platform_oauth_redirect`. If the management page shows a different callback, add only that exact HTTPS address to `CUFF_MCP_REDIRECT_URIS` and restart the MCP server.
3. Start the connection yourself and check the reference and callback. For reads, run `node bridge/mcp-server.js --approve REF` on the computer. To also send messages, enable `"CUFF_MCP_WRITES": "1"` in the bridge's `config.json` and run `node bridge/mcp-server.js --approve REF --write --chatgpt`. Enter the one-use code on the sign-in page. This grants [the write tools](MCP.md#write-tools), including starting conversations by default, answering Claude project cards and interrupting supported turns. The switch affects every client already approved for writes.
4. Ask ChatGPT to list sessions, identify the intended Claude chat, call `send_session_message` with its project and session, then read `get_session` again after Claude finishes. Sending acknowledges delivery. Replies are read on demand. A browser ChatGPT conversation does not become a bridge session.

When you install or refresh the local Codex plugin with an HTTPS `CUFF_MCP_URL` configured, it registers the public MCP endpoint alongside the startup hook. Sign in to Cuff Code in Codex and approve the matching reference with `node bridge/mcp-server.js --approve REF --write --codex`. Credentials stay outside the plugin. If the bridge was offline during tool discovery, reconnect after the hook starts it.

Without the plugin, run `codex mcp add cuff-code --url https://<hostname>/mcp` and `codex mcp login cuff-code` if sign-in is still needed. Use `--codex` on the **approval command** for Codex and `--chatgpt` for ChatGPT for a loopback or custom callback. The stable ChatGPT callback selects that label automatically. Other connections default to Claude Duet. The label belongs to the approved sign-in and survives refresh. It is a label, not proof of who wrote the message. Reconnect previously approved clients to change it.

## Local Codex chats on watch, phone and MCP

Install a current Codex CLI with [app-server support](https://developers.openai.com/codex/app-server/) and sign in as the computer user who runs the bridge. Check that `codex --version` works there. Add the following key to the existing bridge configuration and restart the bridge when idle.

```json
{ "CUFF_CODEX": "1" }
```

- `CUFF_CODEX_BIN` optionally names the executable. On Windows use the full path to `codex.exe` if the bridge cannot find it. Do not include command arguments.
- `CUFF_CODEX_CWD` optionally sets the working directory for new watch chats. It defaults to your home directory. Existing threads keep their own folder.

**Check who can read your chats before enabling Codex.** Paired devices and all existing MCP readers gain access to recent chat text, folder details, model settings and account information across enabled profiles. Review approved clients with `node bridge/mcp-server.js --status`. Set `CUFF_CODEX` to `0` and restart to disable the integration.

### Accounts

The default profile uses the bridge user's `CODEX_HOME` or `~/.codex`. For another ChatGPT account, open the bridge's local setup page and go to **Accounts > ChatGPT through Codex**.

1. Enter a short profile name such as `work` and select **Add ChatGPT account**.
2. Select **Continue sign-in with ChatGPT** and choose the intended account in the browser. Return to setup and press **Refresh**. Check the email before sending a message.
3. On the watch, open **New chat > OpenAI**. If several Codex profiles are signed in, tap **Switch account** to cycle through them. The watch remembers this choice separately from Claude. Opening an existing conversation always uses its own profile.

<img src="guide/screens/codex-switch.png" width="240" alt="Switching the account for a new Codex chat"> <img src="guide/screens/codex-account.png" width="240" alt="ChatGPT account and usage details">

Each added profile gets a separate Codex home under `codex-accounts/<name>` in bridge state. Its settings, sign-in and history are separate from the default profile. Finish any active turns before choosing **Remove**. This signs out the added profile and moves its folder into `removed-codex-accounts`, preserving local history. Manage the default profile with the Codex CLI.

### Conversations and usage

Select **New chat > OpenAI > Codex** or open a recent chat from Home or Folders. The bridge looks up the latest 40 threads per profile and Home shows up to 40 recent sessions across accounts. Archiving in Cuff Code leaves Codex history intact. The paired phone handles requests and reply notifications.

The badge shows the provider, two letters of the model name and effort bars. **G·SO** means GPT Sol and **C·SO** means Claude Sonnet. Tap the model badge in an idle chat, choose a model and reasoning effort offered by that account and tap **Apply**. This schedules the change for the next message sent through the bridge. Until Codex reports the selection, the model screen also shows the previous settings. Once Codex confirms the change, later desktop changes take precedence. If the effort is unavailable, the screen labels a model default when one is known.

<img src="guide/screens/codex-bar.png" width="240" alt="GPT model version and effort bars above the chat">
<img src="guide/screens/codex-model.png" width="240" alt="Codex model and permission settings">

Context uses the latest available token count divided by the model context window. Use **Compact** to ask Codex to summarize a long conversation. Account usage and reset times come from Codex. Some plans report only a weekly window. A missing five-hour reading does not mean zero usage.

### Tasks and background work

Swipe left from a Codex conversation to **Tasks**. Swipe once more for **Updates**. A goal appears with its current status. If Codex shares a plan while the bridge is connected, the steps show pending, working or complete. Some CLI versions provide goals without step-by-step plans.

<img src="guide/screens/codex-tasks.png" width="240" alt="Codex plan steps followed by background jobs">

The jobs list combines commands and helper activity from the last eight turns with live events and available background terminals. Tap a linked helper to read its chat. The bridge verifies that the helper belongs to the parent chat. The bridge keeps live plan steps and its own local queue in memory. Restarting the bridge clears them. Terminals from other app-server processes may be invisible. Claude worker limits do not control Codex.

Home, Updates and the watch tile hide `codex exec` runs inside `.claude/worktrees/`, including past reviews. You can still find them in the Codex folder and through MCP. The rule uses the working directory, so it also hides runs you launch manually there. Chats you start on the watch and `codex exec` runs elsewhere stay visible.

### Messages and notifications

**Send to open Codex chats.** In bridge setup, set **Send to open Codex chats**
(`CUFF_CODEX_DESKTOP_QUEUE`) to `1`, save and restart the bridge. This is off by default.
**The desktop chat’s permissions and approval settings apply**, including any permission to
edit files. The watch’s read-only setting applies only to turns the bridge starts itself.

With a compatible Codex CLI, you can leave the chat open on your computer or phone.
Send a message as usual. If Codex is idle, it should pick up the message within a few seconds.
If the desktop app is working, tap **Reply** to send a follow-up that starts after the current turn.

**Waiting for desktop** means your message hasn’t started yet. **Clear queue** removes
pending watch messages tracked by this bridge without stopping the current turn or deleting
messages queued from your computer. Codex keeps its own queue across bridge restarts.
After a restart, manage those messages in Codex. If delivery is uncertain, check the chat
and queue before sending again.

If the setting is off or Codex lacks native queue support, the bridge waits up to 30 minutes
for the desktop to release the chat. Close the chat there if it’s still waiting after the turn ends.

Tap **Reply** and speak or type as usual. With **Steer with watch replies** enabled (`CUFF_CODEX_AUTO_STEER=1`), Codex can use your message during the current watch turn. The bridge also asks Codex to keep replies short in new watch chats and run independent commands in the background when practical. Chats running in another app still use its queue.

To save a message for the next turn, type `/queue` before it. With automatic steering off, **Reply** saves up to ten follow-ups for that conversation. Each starts after the previous turn completes. Stop clears waiting messages. Interrupting a turn, a failed turn or disconnecting also cancels pending sends. Answer any outstanding question or permission prompt before queuing more. Relay clients cannot add to this queue.

Replies, pending questions and background completions can appear in **Updates** and through the phone's **Push new replies** link. Enable **Reply notifications** on the watch and allow notifications. The phone's backup check can pick up missed replies. A chat already open on the watch suppresses duplicate reply alerts.

### Desktop watch replies (preview)

Tap **Reply** as usual. During a local Desktop turn, Codex can pick up your message after a tool finishes. Long commands or stretches of reasoning can delay pickup. Use `/queue` to save a message for the next turn.

For a local test, run the updated bridge with `CUFF_CODEX_DESKTOP_QUEUE=1`, `CUFF_CODEX_AUTO_STEER=1` and `CUFF_CODEX_INBOX=1`. From the checkout, run `node bridge/codex-plugin.js codex <state-folder> <installed-start.js> --inbox` with your actual paths. This adds the local inbox alongside the startup hook and any configured MCP endpoint. Review the hooks under **Settings → Hooks**. Codex may ask to use `take_watch_reply` and `ack_watch_reply`. Approving only those two for repeated use keeps other tool permissions unchanged. Open a fresh chat to load the tools. Starting chats over MCP has separate [write and start settings](MCP.md).

The preview covers the default local Codex profile. The hook offers a message only to the matching turn. Codex gets the text as a tool result after the bridge confirms removal from the queue. The watch shows acknowledged replies while the bridge keeps them in memory (up to 64). Desktop won’t show them as separate user messages.

If Codex skips pickup, the message stays queued. If pickup succeeds but confirmation fails, check the conversation before resending. The bridge won’t replay it automatically. To turn the preview off, unset `CUFF_CODEX_INBOX`, restart the bridge and reinstall the plugin without `--inbox`.

### Interactive requests

A watch-started chat can present supported Codex questions as buttons or take a typed or dictated answer. Secret questions are excluded. Set `CUFF_CODEX_APPROVALS` to `1` and restart the bridge to enable watch prompts and the permission picker. When a command needs approval, **Allow** runs it once and **Deny** blocks it. With prompts off, the bridge blocks commands that require approval. **Review the entire command and folder before allowing it.** No answer within five minutes declines the request. Network policy changes, session-wide grants, file-change approvals and additional permission requests are unsupported. MCP relays do not receive interactive approvals.

In the model menu, tap **Read only** and confirm **Allow edits?** to let future watch turns edit the working folder shown on the watch. Check that folder before confirming. Tap **Workspace edits** to return to read-only. The choice lasts for this chat until you switch back or restart the bridge. It leaves the running turn and relay messages unchanged. Commands outside the sandbox can still require approval.

### From Claude

Connect the same [MCP server](MCP.md#adding-it-to-claude) with write approval. Use `list_accounts` and `get_usage` with the account ID. Try `list_sessions(account="OpenAI")` for all Codex profiles or use a profile ID such as `openai.codex` or `openai.codex.work`. Use the returned project and session with `send_session_message` and `get_session`. Use [start_session](MCP.md#starting-conversations) for a new session when enabled. MCP cannot change models. Each relay carries its own header and cannot grant watch approval.

Bridge turns default to the read-only filesystem sandbox. Review local tool connections before enabling remote sends. Claude Projects and their coordinator cards remain specific to Claude. The bridge releases its writer when turns and tracked background terminals finish.
