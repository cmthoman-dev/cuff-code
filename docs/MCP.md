# The MCP server: your chats for a Claude on another account

`bridge/mcp-server.js` is a remote MCP server ([streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http),
MCP 2025-06-18) that lets a Claude you add it to as a custom connector read what the bridge reads: the Claude Code
sessions and Claude Projects on this computer, on every claude.ai account the bridge is signed in to. A Claude on
another account can then check your sessions on both.

It is **off** unless you start it, and **read-only**: it sends nothing to any chat, answers no question or
permission prompt, and changes nothing. It is a program of its own beside the bridge, which it reaches as the
watch does (https held to the bridge's key, with the bridge's token after the bridge has proved it knows it). The
bridge's API is not changed and is never put on the internet: the MCP server makes only the reads listed below
of it, and its token never leaves this computer.

## Tools

| Tool | What it gives | Bridge read |
| --- | --- | --- |
| `list_accounts` | The accounts the bridge is signed in to, each with its weekly usage | `GET /api/home` |
| `list_sessions` | Recent sessions (up to 40), each with its account, folder and state (working, asking, blocked on a permission prompt); `account` filters by id, name or email | `GET /api/home`, `/api/details` |
| `list_folders`, `list_folder_sessions` | The folders with sessions, and one folder's sessions | `GET /api/projects`, `/api/sessions` |
| `get_session` | One session: details, its latest messages (`messages`, 1 to 100, default 20), the question or permission prompt it waits on, its tasks and background jobs | `GET /api/messages`, `/api/details`, `/api/tasks` |
| `list_projects`, `get_project` | Claude Projects; one project's coordinator chat, its threads' notes and reports, the question cards waiting on you | `GET /api/home`, `/api/project` |
| `recent_updates` | What changed in the last 24 hours, what waits on you first | `GET /api/home` |
| `get_usage` | One account's weekly, five-hour and Fable usage | `GET /api/usage` |

Every tool is marked `readOnlyHint`. These reads are the ones the watch makes, with the same side effects: reading
a Claude Project's chat can, when the direct read fails, ask its Watch relay thread to look (as opening it on the
watch does).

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

- Clients may send you back only to Claude's connector callback, exactly (`https://claude.ai/api/mcp/auth_callback`,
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
  time (it was copied) signs that client out. Sent again by its own client within 30 seconds, it is taken for a
  retry whose answer was lost and only refused. Tokens are kept on disk before they are handed out; when that write
  fails, none are, and the old refresh token stays good.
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
  instead.
- Sign-in pages: at most 100 open, a client's newest two. To make room the oldest page nobody has made an approval
  code for goes; one you have run `--approve` for is never pushed out.
- Registrations nobody finished go after a day, at most 100 are kept, and they never push out a client you approved.

**Signing out.** `node bridge/mcp-server.js --status` lists the approved clients and when each was last used;
`--revoke` signs every client out at once, a running server included (each has to be added and approved again).

## Running it

| Setting | Default | |
| --- | --- | --- |
| `CUFF_MCP_URL` | (required) | The public address clients use, e.g. `https://mcp.example.com`: the issuer, the resource and the only host served |
| `CUFF_MCP_HOST` | `127.0.0.1` | Where it listens |
| `CUFF_MCP_PORT` | `8479` | |
| `CUFF_MCP_ORIGINS` | | More browser origins let in, comma-separated |
| `CUFF_MCP_REDIRECT_URIS` | | More https addresses a client may send you back to, exactly, comma-separated |
| `CUFF_MCP_CERT`, `CUFF_MCP_KEY` | | A certificate and its key for the public name (PEM files, e.g. from Let's Encrypt). Without them, the bridge's own key, which names no host: fine behind a proxy that doesn't check it, not for clients reaching the server directly. A renewed file is taken up within the hour |
| `CUFF_MCP_CLIENT_IP_HEADER` | | Behind a reverse proxy or tunnel: the header it puts the caller's address in (`X-Forwarded-For`, of which the last entry counts; `X-Real-IP`; `CF-Connecting-IP`; ...). Only when nothing but that proxy can reach the port: anyone else could make the header up |
| `CUFF_MCP_TLS` | | `1`: https on loopback too. Off loopback it is always https |

Each is read from the environment, else from the bridge's `config.json`. Then:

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
- https all the way. A proxy that ends TLS itself talks https to the server, which uses the bridge's own key unless
  you give it a certificate (the proxy then must not check it, or check it against that key).
- Only that route reaching the port: a firewall rule that lets in only the proxy's address (or only the internet,
  for a port forward). With a proxy, set `CUFF_MCP_CLIENT_IP_HEADER` so the limits count each caller.
- Never the bridge's port: the bridge's API has only its token and key pin, and is for the phone and watch.

For example:

- **A port forward** on the router to `CUFF_MCP_HOST`:`CUFF_MCP_PORT`, with `CUFF_MCP_CERT` and `CUFF_MCP_KEY` a
  certificate for the name (e.g. from Let's Encrypt, by DNS challenge). No proxy; each caller is its own address.
- **A reverse proxy** (Caddy, nginx, Traefik) that has the certificate and forwards to
  `https://<computer>:8479`, with `CUFF_MCP_CLIENT_IP_HEADER=X-Forwarded-For`.
- **A tunnel** (Cloudflare Tunnel, ngrok, Tailscale Funnel and the like) whose public name forwards to
  `https://<computer>:8479`. With Cloudflare Tunnel: turn on No TLS Verify for that route (the bridge's key names no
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
revoking, hashes on disk, the limits, and the tools' answers. With the [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
(`npx @modelcontextprotocol/inspector`), connect to `https://<hostname>/mcp` with "Streamable HTTP" and go through
its OAuth flow.
