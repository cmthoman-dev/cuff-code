# Privacy: what is kept, where, and what leaves

Cuff Code has three parts: the watch app, the phone app and the bridge on your computer. This
page says what personal data each one handles, where it is kept, what is sent out, and how to
delete it all. It describes what the code does; if you change the settings it describes, the
answers change with them. It is not legal advice and it is not a privacy policy for a service,
because there is no service: the project runs nothing for you.

**The short version.**

- Cuff Code's own code has **no telemetry and no analytics**, and no account with the project.
  The watch and phone apps talk only to the bridge address you paired them with. The bridge talks
  to Anthropic (through the Claude CLI, and in three places with the CLI's own login), and downloads
  the things you ask it to set up.
- **Your voice is processed on your computer.** The microphone audio never leaves your home network
  and is not saved. What you dictate becomes text, and text you send goes to Claude, so it goes to
  Anthropic.
- A few libraries the project uses have their own network behaviour (a Google component in the
  phone app, ONNX Runtime and Hugging Face libraries in the speech server). They are described
  [below](#what-leaves-your-computer-and-your-phone); the speech server is started with the
  telemetry switches the publishers document turned off.
- Between the phone (or watch) and the bridge the traffic is **https**, with the bridge's own
  certificate, whose key the pairing code pins. See [the note](#https-on-your-home-network).

## Contents

- [The things, one by one](#the-things-one-by-one)
- [Where things are kept](#where-things-are-kept)
- [What leaves your computer and your phone](#what-leaves-your-computer-and-your-phone)
- [https on your home network](#https-on-your-home-network)
- [Deleting everything](#deleting-everything)

## The things, one by one

**Microphone audio.** The watch app records only while the dictation screen is listening (it asks
for the microphone permission; the phone app asks for none). The audio goes to your computer as it
is recorded: through the phone, or, if the watch is on Wi-Fi and reaches the bridge itself, straight
to it ([ARCHITECTURE.md](ARCHITECTURE.md#dictation)). The bridge hands it to the speech server on
the same computer, which listens only on `127.0.0.1`. No part of this path writes the audio to a
file: it is held in memory while it is read, and the speech server writes a voiceprint file only
when you record your voice for Voice match. The watch stops recording a message after five minutes
(and a voice sample after 30 seconds), and the speech server ends a message that runs past twenty
minutes of audio.

**Wrist motion.** In conversation mode, while a chat or the dictation screen is lit, the watch app reads
which way gravity points (the watch's gravity sensor, which needs no permission) to notice the wrist
rolled over, the gesture that dims the screen. The readings are used as they come and then dropped: none
is kept, and none leaves the watch.

**Transcripts.** The speech server turns the audio into text and sends it back as you speak. The
text appears on the watch for you to read and send. It is not kept by the project. Once you send it,
it is a message to a Claude Code chat, and Claude Code keeps chats in its own folder
(`~/.claude/projects`), as for any session you type. Two copies the project itself keeps:

- `stt.log` records each dictation pass: its length, time, the number of words and, for Voice match,
  a score; and each voice sample for Voice match: its length, and whether it was saved or why not. **It does not record what you said** unless you turn on `CUFF_STT_LOG_TEXT=1`
  (off by default; on the setup page too). Then it holds the words and the text before them, for
  looking into a bad transcript. It is trimmed at 2 MB by moving it to `stt.log.old`, so delete both
  files when you are done.
- `cloud-sent.jsonl` records the text you send from the watch to a Claude Project's coordinator or
  thread, with a time and whether it went through. It is how the project chat on the watch shows your
  own messages. It is never trimmed.

**Voiceprint.** If you turn on Voice match and read the text on screen, the speech server computes
a speaker embedding (a list of numbers describing your voice) from the sample, and saves it as
`voiceprint.npy` in the bridge's folder. The sample audio itself is not saved. The file is used
only on your computer, to compare each half second of what you say. Treat it as personal data: with
the same model and the file, someone can test whether another recording sounds like you. It leaves
no copy elsewhere. Delete `voiceprint.npy` (or long-press Voice match on the watch to record again)
to remove it. With Voice match on and no voiceprint, dictation is refused rather than let anyone
through.

**The token.** The bridge makes a random 32-character token the first time it starts and keeps it
in `token`. The phone and watch apps keep a copy so they can reach the bridge. Every request to
the bridge carries it, and anyone who has it can run Claude on that computer, so keep it private.
On the computer the file is created owner-only where the system honours that (mode 600 in a mode 700
folder on macOS and Linux). On Windows the file modes do nothing, so `install.ps1` limits the bridge's
folder (and with it the token) to your account and the system with `icacls`, and the
[doctor](SETUP.md#checking-it-and-removing-it) checks that nobody else can open it; without the
installer the folder has your user folder's usual permissions, so run the installer (it changes
nothing it has already done). On the phone and the watch
it is kept encrypted with a key held in the Android Keystore; where a device's keystore cannot be
used, it is kept in the app's private storage unencrypted, as earlier versions did. The apps do not
allow Android backups of their storage. The bridge never writes the token to its log. The setup
page shows it as a pairing code only on that computer, on request, for two minutes.

**Logs.** `bridge.log` and `bridge.err.log` hold the bridge's own output: start-up lines, chat
and session ids, and errors. The bridge does not log your messages, but error output from other
programs it runs can contain pieces of text, so treat the logs as private. `CUFF_LOG=1`
adds one line per request the bridge receives (the method and the first 90 characters of its
address, which holds ids but not message bodies or the token). The Android apps write ordinary
Android log lines with timings and states, not message text.

**Notifications on the watch and phone.** What a notification shows on a locked or dimmed screen is
kept short on purpose: reply notices, permission prompts ("Allow ...?" with the command or file) and
the notice that wakes the screen to read a reply aloud are marked private, so the lock screen shows
only "A chat replied" or "A chat needs you", and the command or reply is shown once the watch is
unlocked. A permission notice goes away by itself after 8 hours, as the computer stops waiting then.
The bridge sends the watch at most the first 300 characters of a command or path, and says when it cut it.
To wake the screen for a reply read aloud (conversation mode, screen fully off) the watch app asks to show
full-screen notifications; Android 14 and later let you turn that off per app, and then the screen just
stays dark. It asks to post notifications (Android 13 and later) when you turn on reply notifications, and
when you turn on conversation mode, whose small status icon is a notification. The phone app shows a silent, minimum-importance ongoing notification while it relays a dictation
("Relaying a voice message from the watch") and, without notification access, while the watch app is in
front ("Keeping the watch's screen up to date"): it keeps Android from stopping the app meanwhile. It restarts its link to the bridge after the phone reboots or the app is updated.

## Where things are kept

**On your computer**, in `%USERPROFILE%\.cuffcode\` (`~/.cuffcode/` on macOS and Linux)
unless `CUFF_STATE_DIR` moves it. [BRIDGE.md](BRIDGE.md#files-it-keeps) lists every file.
The ones that matter for privacy:

| File or folder | What it holds |
| --- | --- |
| `token` | The access token. |
| `setup-key`, `stt-secret` | Random keys of this start of the bridge: to open the setup page, and for the speech server. They are made again at each start. |
| `voiceprint.npy`, `voicematch.json` | Your voiceprint, and whether Voice match is on and how strict. |
| `stt.log`, `stt.log.old` | Dictation passes: lengths, times, scores; the words only if you turn that on. |
| `node-path`, `restart-sessions.log`, `private-browser.cmd` | The path of the Node.js the bridge runs with; what `restart-sessions.js` did (short session ids, their names or folders, and whether each was at work); a two-line launcher for your browser's private window. No message text. |
| `cloud-sent.jsonl` | The text of messages you sent to project coordinators and threads. |
| `runs/`, `runs.json` | The output of Claude processes for chats the bridge runs, so a restarted bridge can follow them. It holds the chat's text while a run is going; a run's files are deleted when it ends, and leftovers are cleared when the bridge next starts. |
| `logins.json` | For each Claude login folder, which account it belongs to: the account's email address and organisation id, keyed by a hash of the login token (no tokens). |
| `accounts/` | The sign-in of each extra claude.ai account you added on the setup page. Claude Code keeps its login there. |
| `usage.json` | The last usage reading of each account. |
| `apps.json` | The version numbers the watch app and the phone app last said they are, and when. |
| `titles.json`, `archived.json`, `restored.json`, `session-models.json`, `rc.json`, `moves.json`, `windows.json`, `settings.json`, `voice.json`, `tts-cpus`, `relay-renew.json` | Chat titles you gave, chats you archived, model choices, working folders and similar settings and bookkeeping. They hold names and paths, not message text. |
| `thumbs/` | Small pictures of image files that a chat named. |
| `bridge.log`, `bridge.err.log`, `bridge.pid` | Output and process number of the running bridge. |
| `quick-chat/` | The folder quick chats run in. |

Elsewhere on your computer:

- `bridge\stt\models\` holds the speaker model; `bridge\stt\.venv` holds the speech server's Python
  packages (in a release install both are in `%LOCALAPPDATA%\cuff-code\stt\` instead, shared by every version); `%USERPROFILE%\.cache\huggingface` holds the downloaded speech and punctuation models
  ([MODELS.md](MODELS.md)).
- The `tontaube` WSL distro, if you set up the computer voice, holds the voice server, its models
  and any voice recordings you put in its voices folder. Text the bridge sends it to speak goes to
  `127.0.0.1` inside your computer.
- **Claude Code's own folder** (`~/.claude`) holds your chats and Claude's login. Claude Code writes
  that, not this project; the bridge reads it to show your chats on the watch.

**On the phone** (the app's private storage): the bridge address and token (the token encrypted, as
above), and small bookkeeping, such as when each chat's latest reply was passed to the watch. The
phone app has the notification-access permission only to keep Android from freezing it; the code
reads no notification.

**On the watch** (the app's private storage): the bridge address and token (encrypted as above), a
saved copy of the Home list (the names of your projects and chats), which paragraphs of replies you
have heard in conversation mode (kept as short hashes, not text), when each chat was last notified, and when
you last had each chat open (for the Updates page, up to 300 chats).
Dictated audio and chat text are not stored.

## What leaves your computer and your phone

| To whom | What | Why |
| --- | --- | --- |
| **Anthropic**, through the Claude Code CLI on your computer | Your messages (typed, or dictated and sent as text), and what Claude Code reads and does for them, as in any Claude Code session | That is what the project is for. It is governed by your account's terms with Anthropic ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms), [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), [Privacy Policy](https://www.anthropic.com/legal/privacy)) |
| **Anthropic**, as Remote Control | Chats started or continued from the watch run as Claude Code background sessions with Remote Control, so they also show in the Claude mobile app, the desktop app and claude.ai/code ([SETUP.md](SETUP.md#chats-on-your-phone-and-desktop)). That means the conversation is synced through Anthropic | So you can carry on in any of those. `"CUFF_RC": "0"` in `config.json` turns it off |
| **Anthropic**, directly from the bridge, with the CLI's own login | Three read requests to `api.anthropic.com`: your account's profile (to tell which account a login is), your usage figures, and a Claude Project's chat events | The account name, the usage rings, and the project chat and question cards on the watch. The bridge asks for them with the access token Claude Code stored; no model turn is used. These are not documented public APIs and may change or stop working. Details: [the Claude CLI's saved login](#the-claude-clis-saved-login) |
| **Hugging Face**, **GitHub**, **PyPI**, **Astral**, **Ubuntu's archives** and the like | The download requests for the models, packages and install scripts you set up ([SETUP.md](SETUP.md) steps 6 and 7; [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md)). Like any download, each shows your IP address and what you asked for | Setting up dictation, Voice match and the computer voice. Once the dictation models are downloaded the speech server does not contact Hugging Face to load them ([below](#what-leaves-your-computer-and-your-phone)) |
| **Google**, from the phone, if you use **Scan pairing code** | Google's code scanner runs inside Google Play services. Google says it needs no camera permission for the app, that the image is processed on the device and "Google doesn't store the results or image data" ([ML Kit code scanner](https://developers.google.com/ml-kit/code-scanner)). Google's ML Kit terms say the ML Kit APIs "also send metrics about the performance and utilization of the APIs in your app to Google", and may contact Google's servers for bug fixes and updated models ([ML Kit terms](https://developers.google.com/ml-kit/terms)). The first use downloads a module through Play services | You can skip the scanner and pair with the link instead ([SETUP.md](SETUP.md#pair-the-watch-no-adb)). This is Google's component, under Google's terms; the project does not control it |

Things the project does **not** do: it has no server of its own, no calls home, no update check,
and no analytics or crash-reporting library of its own in either app (the one component in the
phone app that reports metrics is Google's code scanner, in the table above). The apps talk to the
bridge address you gave them and to no other: the phone app only makes requests for the watch to
the bridge the watch is paired with.

### The Claude CLI's saved login

Claude Code (the `claude` command) saves your sign-in on your computer, in `.credentials.json` in its
configuration folder (`~/.claude`, or the folder of an extra account you added on the setup page).
What the bridge does with it:

- It reads the **access token** from that file, on your computer, and uses it for exactly three
  things: the account's **profile** (which account a login belongs to), the **usage figures** (the
  rings), and **reading a Claude Project coordinator's chat and question cards** (so the watch can
  show them without a model turn). Each is a read request to `api.anthropic.com`.
- Those endpoints are **not documented public APIs**, and Anthropic may change them or stop them
  working at any time. When one fails the watch shows less (no rings, no direct project chat; the project chat falls back
  to asking the coordinator through a relay thread) and nothing else breaks.
- **Ordinary chats do not use the token.** Messages you send from the watch go through the Claude
  CLI itself, which signs in as it always does.
- The token is **not sent anywhere except `api.anthropic.com`**, is **not written to the bridge's
  files or log** and is not passed to any other program. The one thing kept from it is a one-way
  hash (scrypt, made to be slow to reverse), used to remember which account a login belongs to (`logins.json`, see
  [Where things are kept](#where-things-are-kept)). The bridge reads the login file but never
  writes to it; Claude Code renews the token itself.
- It is **your own login for your own account**, on your own computer. Each person who uses the
  bridge signs the CLI in with their own account; do not copy a login to another person's computer.
- Using the bridge this way is subject to your terms with Anthropic. Read them yourself:
  [Commercial Terms](https://www.anthropic.com/legal/commercial-terms),
  [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) and
  [Usage Policy](https://www.anthropic.com/legal/aup). This page describes what the code does; it
  does not tell you whether those terms allow it.

Libraries in the speech server, which Cuff Code does not control:

- **ONNX Runtime** (used by dictation) documents in its own `Privacy.md`, shipped in the package,
  that its official builds can send trace events to Microsoft, are on by default in official builds
  and are "subject to user consent", and that setting the environment variable
  `ORT_DISABLE_TELEMETRY=1` before it starts turns the upload off (its older Windows tracing backend
  does not use that variable). **The bridge sets it** for the speech server it starts, and
  `bridge/stt/server.py` sets it itself before the library loads, so a server you start by hand
  behaves the same. Cuff Code has not tested what your build would send without it.
- **Hugging Face's libraries** document a telemetry switch (`HF_HUB_DISABLE_TELEMETRY=1`, or
  `DO_NOT_TRACK=1`) for the usage data they collect
  ([documentation](https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables)).
  **Both are set** the same way (bridge and `server.py`). If you have set any of the three
  variables yourself, even to `0`, your value is kept.
- **Model loading.** When every file of a pinned model is already in the Hugging Face cache, the
  speech server loads it from there without contacting Hugging Face (no "has it changed?" request).
  Only a missing or half-downloaded model is fetched, as before.
- **The Tontaube voice server and its Python packages** have not been audited here beyond their
  documented model downloads. If that matters to you, you can block the `tontaube` distro from the
  network once it has downloaded its models.

Your operating system, Wear OS and Google Play services have their own data practices, which are
outside this page.

## https on your home network

By default (`CUFF_HOST` is `127.0.0.1`) the bridge listens only on the computer itself and nothing
on the network can reach it. To let the phone in you set it to listen on your network, and then:

- Everything between the phone (or the watch, when it connects by Wi-Fi) and the bridge travels over
  **https**: the token in every request, your messages, Claude's replies, and the audio you dictate
  or record as your voice sample. The bridge makes its own key and certificate (`tls-key.pem`,
  `tls-cert.pem` in its folder); the pairing code carries a fingerprint of the key (the "pin"), and
  the apps accept that key and no other, so someone else on the network can neither read the traffic
  nor stand in for the bridge. Nothing leaves your computer for this: no certificate authority is
  asked.
- Plain http is answered only on the computer itself, and only for its own tools (the setup page,
  the plugin's permission hook, the doctor's identity check). Everything the phone and watch ask is
  https only, from the network and from the computer alike, so a route of your own has to pass
  https through to the bridge. A phone or watch paired before the bridge used https still sends its
  first request in plain http, token included; the bridge refuses it without reading it, and the
  phone shows that it has to be paired again. There is no setting to let it in. As that token has
  crossed the network unencrypted, change it once the apps are updated (the setup page reminds you
  when it has seen such a request from another machine;
  [SETUP.md](SETUP.md#updating-to-https-on-the-home-network)).
- Anyone on the network who has the token can still run Claude on your computer: keep the token
  private, and on a shared or public network do not set the bridge to `0.0.0.0`.
- The apps take the bridge's address, token and pin only from a pairing code (scanned or pasted on
  the phone, or the adb command that carries the same link), refuse plain http addresses and codes
  without a pin, and hold every
  connection to the pin, whatever the route: a certificate a public authority signed does not stand
  in for it. They never switch from https to http.
- The setup page's Checks warn you when the bridge listens on every network interface. Ways to
  narrow it (bind to one address, firewall to the phone, or a route of your own) are in
  [SETUP.md](SETUP.md#1-settings-for-your-home-network).
- Between the watch and the phone the link is the usual Wear OS connection, which Google's Play
  services provide; this project neither adds nor removes anything there.

## Deleting everything

Stop things first, then remove what they left. Deleting is permanent.

**On Windows, `uninstall.ps1` does steps 1 to 4 for you** and asks before each one
([SETUP.md](SETUP.md#checking-it-and-removing-it)). Run it with `-WhatIf` first to see the list:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -WhatIf
```

It stops the bridge and the dictation server; removes the firewall rule "Cuff Code bridge (LAN)"
and the scheduled task "Cuff Code bridge" if you made them; and, only when you add the switch for
each, deletes the bridge's folder (`-RemoveState`: token, voiceprint, logs, extra accounts' sign-ins),
the speech environment, the speaker model and the speech models in the Hugging Face cache
(`-RemoveSpeech`; other programs may use the same cached models) and the `tontaube` WSL distro
(`-RemoveDistro`). It deletes only the exact folders it expects, never follows a link, and leaves
Claude Code's own folder and login alone. It does not remove the plugin
(`claude plugin uninstall cuff-code@cuff-code`, then
`claude plugin marketplace remove cuff-code`), the two apps or your chats. The notification-area
icon goes with the bridge. The numbered list below is the same thing by hand, and the way on macOS and
Linux (where there is no script).

1. **Stop the bridge:** `.\bridge\start.ps1 -Stop` (`node bridge/start.js --stop` on macOS and
   Linux). The dictation server keeps running on its own: end the `python.exe` that runs from
   `bridge\stt\.venv` (Task Manager) if it is still there. Remove the plugin and its marketplace:
   `claude plugin uninstall cuff-code@cuff-code`, then
   `claude plugin marketplace remove cuff-code`. If you used `-Lan`, remove the firewall rule
   (administrator PowerShell: `Remove-NetFirewallRule -DisplayName "Cuff Code bridge (LAN)"`), and
   if you made the logon task, `Unregister-ScheduledTask -TaskName "Cuff Code bridge"`.
2. **Delete the bridge's folder:** `%USERPROFILE%\.cuffcode` (`~/.cuffcode`). This removes
   the token, voiceprint, logs and every other file in the table above. It also removes the sign-in
   of any extra claude.ai account you added on the setup page (`accounts\`), which signs that account
   out of the bridge. To delete only your voiceprint, delete `voiceprint.npy` and `voicematch.json`.
3. **Delete the speech models and packages:** `bridge\stt\.venv` and `bridge\stt\models` (a release install:
   `%LOCALAPPDATA%\cuff-code\stt`, and the whole `%LOCALAPPDATA%\cuff-code` folder with the versions), and the
   models (two, three if you used `large-v3-turbo`) in `%USERPROFILE%\.cache\huggingface\hub`
   ([MODELS.md](MODELS.md#where-the-files-are-and-removing-them)).
4. **Delete the computer voice:** `wsl --unregister tontaube` removes the distro, with the server,
   its models and any voice recordings in it. This cannot be undone.
5. **Remove the apps:** uninstall Cuff Code from the phone and from the watch (Settings, Apps; or
   `adb uninstall dev.cuffcode` for each device). That deletes the apps' storage, including the
   saved token and the key that protected it.
6. **Chats and Anthropic.** Chats you had from the watch are Claude Code chats. They stay in
   `~/.claude/projects` on your computer until you delete them there, and, for chats that ran with
   Remote Control, on Anthropic's side until you delete or archive them in the Claude apps or at
   claude.ai/code. How long Anthropic keeps them is set by Anthropic's terms for your account, not
   by this project.
7. **If the token may have been seen** (a shared command, a screenshot, a recorded terminal), you do
   not need to delete everything: delete `token` in the bridge's folder, restart the bridge, and pair
   again.

The project has no copy of any of this to delete: nothing is stored anywhere except on your own
computer, phone and watch, and with the services named above.

## Optional OpenAI connections

[Connecting ChatGPT](OPENAI.md) lets the approved client read bridge chats. Enabling local Codex also shares recent chat text, folder details, model, usage and account details across signed-in profiles with paired devices and existing MCP readers. Messages sent to Codex are processed through the local Codex profile and its configured tools. The bridge reads the tail of local Codex session logs for context and model details. It saves pending model selections in `<profile-id>-models.json` under bridge state. Added Codex homes there can contain sign-in data and private history. Removing an added account signs it out and retains its folder under `removed-codex-accounts`. MCP writes include message text in the local audit log.

For enabled Codex accounts, task descriptions, command lines and helper status may also be visible to paired devices and approved MCP readers. The bridge holds queued messages and pending questions in memory. Optional one-time command approvals are described in [Interactive requests](OPENAI.md#interactive-requests).
