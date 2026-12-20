# The MCP server: your chats for Claude, ChatGPT, Codex and Antigravity

`bridge/mcp-server.js` is a remote MCP server ([streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http),
MCP 2025-06-18). Approved clients can read Claude Code sessions, Claude Projects, Codex threads and Antigravity conversations across
**every account connected to the bridge**. See [ChatGPT and Codex](OPENAI.md)
to connect OpenAI clients or enable local Codex threads, and [Google Antigravity and Gemini](GEMINI.md)
to connect Antigravity or enable local Gemini conversations.

The server is **off by default**. Once you start it, each approved client has **read-only**
access unless you explicitly grant it [write tools](#write-tools). A client with write access
can start sessions, send messages, answer question cards and stop turns. Cuff Code labels those actions
with the approved relay name. Clients can’t approve permission prompts or change settings.

The MCP server runs separately and only makes the requests listed below. It connects to
the bridge over HTTPS using the pinned bridge key and local token. The token stays on your
computer, and the bridge stays private.

## Tools

| Tool | What it gives | Bridge read |
| --- | --- | --- |
| `list_accounts` | The accounts the bridge is signed in to, including provider and available weekly usage, plan and workspace | `GET /api/home` |
| `list_sessions` | Recent sessions (up to 40), each with its account, folder and state (working, asking, blocked on a permission prompt); `account` filters by id, name or email. Use `OpenAI` for all Codex profiles, or `Google` / `Antigravity` / `Gemini` for Antigravity | `GET /api/home`, `/api/details` |
| `list_folders`, `list_folder_sessions` | The folders with sessions, and one folder's sessions | `GET /api/projects`, `/api/sessions` |
| `get_session` | One session with available model, effort and context, its latest messages (`messages`, 1 to 100, default 20), the question or permission prompt it waits on, its tasks and background jobs | `GET /api/messages`, `/api/details`, `/api/tasks` |
| `list_projects`, `get_project` | Claude Projects; one project's coordinator chat, its threads' notes and reports, the question cards waiting on you (with their id and options) | `GET /api/home`, `/api/project` |
| `recent_updates` | What changed in the last 24 hours, what waits on you first | `GET /api/home` |
| `get_usage` | Usage by account ID, including available weekly and five-hour windows and Claude Fable where applicable | `GET /api/usage` |

Each of these is marked `readOnlyHint`. These reads are the ones the watch makes, with the same side effects: reading
a Claude Project's chat can, when the direct read fails, ask its Watch relay thread to look (as opening it on the
watch does).

### Write tools

| Tool | What it does | Bridge request |
| --- | --- | --- |
| `start_session(project, text, folder?)` | Starts a marked Claude Code, Codex or Antigravity session when enabled | `POST /api/relay/start` |
| `send_project_message(project, text)` | Posts to a Claude Project's coordinator chat | `POST /api/cloud/send` |
| `send_session_message(project, session, text)` | Sends to one Claude Code, local Codex or Antigravity session; never starts one | `POST /api/send` |
| `answer_card(project, card_id, option)` | Answers a question card with one of its options, exactly as `get_project` lists it | `POST /api/project/answer` |
| `stop_session(project, session)` | Interrupts the session's turn, as Esc would | `POST /api/stop` |

They are there only for a client you approved with `--approve <reference> --write` (its tokens carry the scope
`cuff.write` as well as `cuff.read`, through every refresh), and only while `CUFF_MCP_WRITES` is `1` in the bridge's
`config.json`. That setting is read again at every call, so setting it to `0` stops every write at once, without a
restart; a connection approved without `--write` never lists them. To give an existing connection the write tools,
disconnect and connect it again, and approve its new sign-in with `--write`.

### Starting conversations

By default, **all clients with write access can start new chats**, including clients you approved before this update. To keep the other write tools but prevent new chats, set `"CUFF_MCP_STARTS": "0"` in `config.json`. Restart the bridge and MCP server, then refresh the client’s tool list. Read-only clients can’t start chats.

1. Call `list_folders`. Use the returned project ID for the target Claude folder or Codex profile. For Codex, optionally set `folder` to a Claude folder ID from that same list to select the working directory. Otherwise Codex uses its configured default. Paths and account overrides are rejected.
2. Prefer an existing conversation. When a new one is needed, call `start_session` with the target and the first message in `text`. Save the returned `project` and `session`. A receipt means the bridge accepted a start. Use `get_session` to read the reply and `send_session_message` for follow-ups. If delivery is uncertain, check recent sessions before retrying.
3. The running bridge permits six start attempts per hour across clients, with one per target per minute. This in-memory budget resets on bridge restart. Starts also count against the shared MCP write budget.

### Write safeguards

- **Marked as relayed.** Each request carries `"from": "duet"`, `"from": "codex"`, `"from": "chatgpt"`, `"from": "antigravity"` or `"from": "gemini"`, and the bridge sends the text under the line
  `[Relayed by Claude Duet, not typed by the user]`, `[Relayed by Codex, not typed by the user]`, `[Relayed by ChatGPT, not typed by the user]`, `[Relayed by Antigravity, not typed by the user]` or `[Relayed by Gemini, not typed by the user]` instead of the watch's `[Typed by the user on their watch, ...]`
  header (a session the bridge runs gets it at the start of its prompt). A rule that trusts the watch's header (see
  [SETUP.md](SETUP.md)) doesn't cover it, so the session takes it as a relay's words, never as your own
  approval. A text holding any of these headers, or a line that reads as one of the watch's asks to a Watch relay thread
  ("The watch is asking ..."), is refused, by the MCP server and again by the bridge. A bridge from before this
  (its home list has no `relays: ["duet"]`) would send the text under the watch's header: the MCP server writes
  nothing to one.
- **Only to what the read tools list.** The project must be one `list_projects` lists, the session one
  `list_sessions`, `list_folder_sessions` or a project's threads list, looked up again at every call; a card one
  `get_project` lists, answered only with one of its options, character for character.
- **Stop only interrupts.** It never ends a session, its process or its background jobs. If a Codex turn is interrupted, the watch reports any queued messages that were not sent. Only the watch can clear messages waiting for desktop Codex. A session the Claude app runs
  can be stopped only through a Watch relay thread, which takes the request as your tap on the watch: that is refused,
  as is a turn that can only be ended by ending its process.
- **At most 30 writes an hour**, for all clients together, refused ones included.
- **Logged.** Every call, done or refused, is a line of `mcp/writes.jsonl` in the state folder: the time, the client,
  the account, project and session, the tool, the whole text or the option, and what came of it. The watch's
  Updates page shows each one that went through on the chat it went to ("Claude Duet sent: ...").

The stable ChatGPT callback and approvals with `--chatgpt` use ChatGPT. For local Codex use `--codex` on approval. The Antigravity callback (`https://antigravity.google/oauth-callback`) and approvals with `--antigravity` use Antigravity; `--gemini` uses Gemini. Other sign-ins use Claude Duet. The bridge must advertise the chosen name in `relays` before the server will write.

## Sign-in (OAuth 2.1)

Claude's custom connectors cannot send a header of their own, so the server is its own OAuth 2.1 authorization
server, and nothing but the sign-in itself is reachable without a token:

| Path | Without a token |
| --- | --- |
| `POST /mcp` | 401, with `WWW-Authenticate: Bearer resource_metadata=...` (where to sign in). `GET` and `DELETE` likewise |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | The discovery documents ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728), [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414)): addresses only |
| `POST /register` | Dynamic client registration ([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)): public clients only, redirect addresses `https://` or `http://localhost` |
| `GET`/`POST /authorize` | The sign-in page; a client gets a code only with the **approval code** (below) |
| `POST /token` | Trades a code (with its PKCE verifier) or a refresh token for tokens |
| `POST /revoke` | Ends a token you hold |
| anything else | 404 |

**Who lets a client in: you, at the computer, for one sign-in at a time.** Anyone can register a client; none
gets a token without an approval code that only this computer makes, for one sign-in page. The page the connector
opens shows a short reference (like `7KQ4`) and the address it sends you back to. On the computer:

```
node bridge/mcp-server.js --approve 7KQ4
```

It shows that sign-in (the client's name, where it sends you back, when the page opened and when the client
registered) and prints a code like `K7QMP-2XWHD` (50 bits, one use, for that sign-in only, until the page expires
after 10 minutes). Type it on the page. Without a reference it only lists the sign-ins waiting. **Approve only a
sign-in you started yourself, just now**: anyone with a Claude account can add a connector for your address and send
you its sign-in link, and the client's name is whatever it says. Your own connector registers a moment before it
opens the page; a client never approved whose registration is more than 15 minutes older than its page is refused.
(Such a link, approved anyway, sends the code to Claude in *your* browser, where Claude's own `state` check should
stop it reaching the other account; this server can't see that.) Five wrong codes end that sign-in; they never touch
another one's code.

**The rules it keeps.**

- Clients may send you back only to `https://chatgpt.com/connector_platform_oauth_redirect`, `https://antigravity.google/oauth-callback`, to Claude's connector callbacks (`https://claude.ai/api/mcp/auth_callback`,
  `https://claude.com/api/mcp/auth_callback`), to a program on the device you sign in on (`http://localhost`,
  `127.0.0.1`, any port), or to an address added by `CUFF_MCP_REDIRECT_URIS`. Registration refuses any other, so the
  server is no open redirect and a code can't be sent to a page someone else can read.
- Authorization code with PKCE (`S256` only), the code bound to its client and redirect address, two minutes, one
  use; a code traded a second time (it was copied) ends the tokens it gave ([RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) 4.12).
- Redirect addresses compared exactly with the registered ones. A bad sign-in request (unknown client or address, no
  PKCE, another server's `resource`) is shown on a page, never redirected; only your Approve or Deny sends you back.
- `iss` and `state` on every redirect back ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)); a `resource`
  ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)) other than this server's `/mcp` is refused, and every token is
  issued for `/mcp` and checked for it.
- Access tokens last an hour; refresh tokens 30 days and rotate: each works once, and one that comes back a second
  time (it was copied) signs that client out, the copy's tokens included. A client may refresh 10 times an hour.
  Revoking a refresh token (`/revoke`) ends the access tokens of the same sign-in too. Tokens are kept on disk before
  they are handed out; when that write fails, none are, and the old refresh token stays good.
- Tokens are random (256 bits) and kept only as SHA-256 hashes (`mcp/store.json` in the state folder). The bridge's
  token is never given to a client (no token passthrough).
- Only requests addressed to `CUFF_MCP_URL`'s host are answered: one that reaches the port by another name (the
  LAN address, a DNS rebinding page) gets an empty 421, discovery documents included. A browser `Origin` other than
  that host, `localhost` (the MCP Inspector) or `CUFF_MCP_ORIGINS` is refused even with a token.
- The sign-in page cannot be framed (`frame-ancestors 'none'`, `X-Frame-Options: DENY`), runs no script, and its form
  may go only to this server and the client's own address. A client's name is shown as one line of plain text, with
  control and direction-changing characters taken out.
- Limits before sign-in. Per caller (the connection's own address when it comes from the internet, or the one a
  proxy names with `CUFF_MCP_CLIENT_IP_HEADER`, below; an IPv6 caller by its /64; off when neither can be told):
  registrations (10 an hour), sign-in pages (30 in 10 minutes), wrong approval codes, failed token requests, failed
  `/mcp` requests. For everyone together, only failures: wrong codes, failed token requests, failed `/mcp` requests.
  A good grant or token is never refused, so nobody's flood can stop your connector's refresh. Registering and opening
  sign-in pages have no limit for everyone (that would be a switch to lock you out); what they make is bounded
  instead. The table of counters holds 10,000 callers; past that the oldest goes, so every caller is still counted.
- Sign-in pages: at most 100 open, a client's newest two, a caller's newest ten (an IPv6 caller by its /48 here). To
  make room a page goes from the caller who holds the most, its oldest first: a flood pushes out its own pages, not
  yours, and one you have run `--approve` for is never pushed out.
- Registrations nobody finished go after a day, and at most 100 are kept: past that one goes from the caller who holds
  the most. One a sign-in page is open for, and a client you approved, are never pushed out.
- A request has 10 seconds to arrive whole. When the server faces the internet itself, one address may hold at most
  16 connections (behind a proxy that count is the proxy's to keep: a proxy that buffers requests, as most tunnels do,
  takes slow senders on itself).

**Signing out.** `node bridge/mcp-server.js --status` lists the approved clients, when each was last used and
whether it has the write tools, and whether writes are on;
`--revoke <client>` (its id, as `--status` shows it) signs that one client out and drops its tokens, and the others
stay signed in; `--revoke` alone signs every client out. Either takes effect within a second, a running server
included; a client signed out has to be added and approved again.

## Running it

| Setting | Default | |
| --- | --- | --- |
| `CUFF_MCP_URL` | (required) | The public address clients use, e.g. `https://mcp.example.com`: the issuer, the resource and the only host served |
| `CUFF_MCP_HOST` | `127.0.0.1` | Where it listens |
| `CUFF_MCP_PORT` | `8479` | |
| `CUFF_MCP_ORIGINS` | | More browser origins let in, comma-separated |
| `CUFF_MCP_REDIRECT_URIS` | | More https addresses a client may send you back to, exactly, comma-separated |
| `CUFF_MCP_CERT`, `CUFF_MCP_KEY` | | A certificate and its key for the public name (PEM files, e.g. from Let's Encrypt). Without them, a key of the server's own (made in `mcp/` in the state folder; never the bridge's, which the watch and phone hold the bridge to), which names no host: fine behind a proxy that doesn't check it, not for clients reaching the server directly. A renewed file is taken up within the hour |
| `CUFF_MCP_CLIENT_IP_HEADER` | | Behind a reverse proxy or tunnel: the header it puts the caller's address in (`X-Forwarded-For`, of which the last entry counts; `X-Real-IP`; `CF-Connecting-IP`; ...). Only when nothing but that proxy can reach the port: anyone else could make the header up |
| `CUFF_MCP_TLS` | | `1`: https on loopback too. Off loopback it is always https |
| `CUFF_MCP_STARTS` | `1` | Set to `0` to disable new chats for write-approved clients |
| `CUFF_MCP_WRITES` | `0` | `1`: the [write tools](#write-tools) work for clients approved with `--write`. In `config.json` only, read at every call |

Each (but `CUFF_MCP_WRITES`) is read from the environment, else from the bridge's `config.json`.

**Installing it** is optional, and nothing of it runs unless you ask: a guided setup (`install.ps1` with no options)
asks whether to run it and, on a yes, for its public address; setup with `-McpUrl https://<name>`
(`install.ps1 -McpUrl https://mcp.example.com`) does the same without asking. Either saves `CUFF_MCP_URL` in `config.json`, and from then on the bridge's
start script (`bridge/start.js`, `start.ps1`, the logon task, the plugin) starts the MCP server with the bridge,
and `--stop` and `--restart` stop and restart it with it. Its output goes to `mcp.log` and `mcp.err.log` in the
state folder. Setting `CUFF_MCP_URL` in `config.json` yourself does the same; taking it out (and restarting the
bridge) turns it off. `uninstall.ps1` stops it, and deletes its sign-ins (the `mcp` folder: the clients you approved)
with `-RemoveMcp` or with the whole bridge folder (`-RemoveState`); the route you set up to it and the connector in
Claude are yours to remove. It listens on `127.0.0.1` until you set `CUFF_MCP_HOST`: nothing reaches it from the internet
until you set up a route to it (below). To run it by hand instead:

```
node bridge/mcp-server.js
```

The bridge must be running; the MCP server says so in a tool's answer when it is not.

**Putting it on the internet** is your choice of route, and nothing in the server depends on one: sign-in, tokens
and limits are all its own ([the bridge's own link](BRIDGE.md#https-on-the-home-network) is not affected). What
any route needs:

- A public name, set as `CUFF_MCP_URL` (`https://<name>`, no path). Requests reach the server with that name as
  their `Host`: a proxy must pass it on as it comes (Caddy and most tunnels do; nginx needs `proxy_set_header Host
  $host`). The server answers no other name.
- https all the way. A proxy that ends TLS itself talks https to the server, which uses a key of its own unless you
  give it a certificate (the proxy then must not check it, or check it against that key).
- Only that route reaching the port: a firewall rule that lets in only the proxy's address (or only the internet,
  for a port forward). With a proxy, set `CUFF_MCP_CLIENT_IP_HEADER` so the limits count each caller.
- Never the bridge's port: the bridge's API has only its token and key pin, and is for the phone and watch.

For example:

- **A port forward** on the router to `CUFF_MCP_HOST`:`CUFF_MCP_PORT`, with `CUFF_MCP_CERT` and `CUFF_MCP_KEY` a
  certificate for the name (e.g. from Let's Encrypt, by DNS challenge). No proxy; each caller is its own address.
- **A reverse proxy** (Caddy, nginx, Traefik) that has the certificate and forwards to
  `https://<computer>:8479`, with `CUFF_MCP_CLIENT_IP_HEADER=X-Forwarded-For`.
- **A tunnel** (Cloudflare Tunnel, ngrok, Tailscale Funnel and the like) whose public name forwards to
  `https://<computer>:8479`. With Cloudflare Tunnel: turn on No TLS Verify for that route (the server's own key names no
  host; the hop is still encrypted), keep its Host header, and set `CUFF_MCP_CLIENT_IP_HEADER=CF-Connecting-IP`.
  Behind NAT between the tunnel's connector and this computer (a router masquerading), the firewall rule must let in
  the address the traffic arrives from, not the connector's own.

## Adding it to Claude

In the Claude account that should read your chats: Settings, Connectors, Add custom connector, with the address
`https://<hostname>/mcp`. Claude opens the sign-in page: run `--approve <reference>` on the computer and type the
code.

## Testing

`node --test bridge/mcp-server.test.js` runs it against a test bridge of its own: no token, a wrong host, a wrong
origin, wrong codes, a stolen code (other client, wrong verifier, wrong redirect, used twice), refresh-token reuse,
revoking, hashes on disk, the limits, floods of pages and registrations, and the tools' answers.
`bridge/mcp-writes.test.js` runs the write tools against a stand-in bridge (scope, the switch, refusals, the limit,
the log), and `bridge/relay-duet.test.js` the bridge's side (the relay header, refused texts, stop). With the [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
(`npx @modelcontextprotocol/inspector`), connect to `https://<hostname>/mcp` with "Streamable HTTP" and go through
its OAuth flow.
