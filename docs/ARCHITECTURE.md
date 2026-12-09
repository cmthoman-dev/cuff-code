# How Cuff Code fits together

What talks to what, and the speech models that run on your computer. Setup is in
[SETUP.md](SETUP.md); the bridge's settings and routes are in [BRIDGE.md](BRIDGE.md).

## Contents

- [The picture](#the-picture)
- [A message, step by step](#a-message-step-by-step)
- [Pairing](#pairing)
- [Background helpers and their limits](#background-helpers-and-their-limits)
- [Permission prompts](#permission-prompts)
- [Dictation](#dictation)
- [Reading replies aloud](#reading-replies-aloud)
- [The always-on notices](#the-always-on-notices)
- [The models](#the-models)
- [Files the speech parts keep](#files-the-speech-parts-keep)
- [Internal names](#internal-names)

## The picture

```mermaid
flowchart LR
  subgraph W["Watch (Wear OS)"]
    APP["Cuff Code app<br/>and tile"]
    WTTS["Watch's own voice<br/>(Android speech engine)"]
  end

  subgraph P["Phone (Android)"]
    RELAY["Cuff Code relay"]
  end

  subgraph PC["Bridge computer"]
    BRIDGE["Bridge<br/>bridge.js, port 8477"]
    BG["Claude Code background service<br/>one session per watch chat,<br/>Remote Control on"]
    CLI["claude CLI<br/>quick chats, opted-out chats"]
    HOOK["Worker limits<br/>bridge/workers.js (hook)"]
    FILES[("Session files<br/>~/.claude/projects,<br/>Claude desktop app data")]
    subgraph STT["Speech to text: bridge/stt/server.py, port 8791 (Windows Python)"]
      VM["Voice match<br/>CAM++ speaker model, CPU"]
      VAD["Silero VAD<br/>drops silence"]
      WH["Whisper distil-small.en<br/>graphics card, or CPU"]
      PUNCT["Punctuation and capitals<br/>punct_cap_seg_en, CPU"]
    end
    subgraph TTS["Text to speech: WSL distro 'tontaube', port 8478"]
      NAT["Tontaube V1.1 'Natural'<br/>graphics card"]
      NATC["'Natural (CPU)'<br/>same voices, on the CPU"]
      FLASH["Tontaube 'Flash'<br/>CPU"]
    end
  end

  subgraph CLOUD["Anthropic"]
    API["Claude models"]
    PROJ["Claude Projects:<br/>coordinator, threads,<br/>Watch relay thread"]
    RC["Remote Control<br/>claude.ai/code sessions"]
  end

  subgraph ELSE["Your other devices"]
    APPS["Claude mobile app,<br/>desktop app, claude.ai/code"]
  end

  APP -- "Bluetooth (Wear Data Layer):<br/>requests, audio channel" --> RELAY
  APP -. "own Wi-Fi or LTE,<br/>when set to skip the phone" .-> BRIDGE
  APP --> WTTS
  RELAY -- "HTTPS (pinned key) + token,<br/>home Wi-Fi or tunnel" --> BRIDGE
  BRIDGE -- "starts; types messages in<br/>(claude attach); Esc to stop" --> BG
  BRIDGE -- "runs" --> CLI
  BG --> API
  CLI --> API
  BG -- "mirrors the session" --> RC
  RC <--> APPS
  BG -. "before each helper agent" .-> HOOK
  CLI -. "before each helper agent" .-> HOOK
  BRIDGE -- "reads" --> FILES
  CLI -- "writes transcripts" --> FILES
  BG -- "writes transcripts" --> FILES
  BRIDGE -- "messages via the CLI's login" --> PROJ
  BRIDGE -- "audio in, words out<br/>(localhost TCP)" --> VM
  VM --> VAD --> WH --> PUNCT
  BRIDGE -- "text in, Opus audio out<br/>(localhost HTTP)" --> NAT
  BRIDGE -. "when picked" .-> NATC
  BRIDGE --> FLASH
```

Only the computer talks to the internet (through Claude Code). The phone reaches the bridge over
your home network, or whatever route back to it you set up, in https held to the bridge's own key,
always; plain http is only for the computer's own tools, on the computer itself
([BRIDGE.md](BRIDGE.md#https-on-the-home-network)). The speech
servers listen only on the computer itself (`127.0.0.1`).

## A message, step by step

1. **You type or dictate** on the watch. The watch sends the request to the phone over Bluetooth
   (Wear OS's Data Layer, path `/cuff-code/http`).
2. **The phone makes the HTTPS request** to the bridge, with the bridge's token, accepting only the
   key named by the pin from pairing, and hands the answer back to the watch. Its other jobs: carrying dictation audio (a Data Layer channel), holding
   the bridge's `/api/sync` and `/api/push` requests for the watch, and reply and permission
   notifications. It reads no notification of the Claude app.
3. **The bridge hands it to Claude:**
   - A **watch chat** (a Claude Code chat started or continued from the watch) runs as a background
     session of Claude Code's own service, with Remote Control on. The bridge types your message
     into it (`claude attach`), so it arrives as yours; a message sent while Claude works is queued
     and read between steps. The same session shows in the Claude mobile app, the desktop app and
     claude.ai/code, and you can carry on there. See
     [BRIDGE.md](BRIDGE.md#chats-as-background-sessions-remote-control).
   - A **quick chat**, a chat on a further account, or one that opted out runs as a headless
     `claude` process of the bridge's.
   - A **session the Claude app runs**, or a **Claude Project**, gets the message through claude.ai
     with the CLI's login (see [SETUP.md step 5](SETUP.md#5-optional-the-watch-relay-thread)).
     The message goes once, as a single note to the coordinator session. The session records it with
     the bridge's header line, so the bridge strips that header when it reads the chat back, and the
     watch shows what you typed once. Requests to the Watch relay thread are not part of that chat.
   Each one opens its reply with a short line acknowledging the message, and moves long work to
   background helpers within the limits set on the watch.
4. **The bridge keeps the chat on the watch current** (`/api/sync`): the watch says what its
   screen shows, the bridge reads the chat from the session files on disk as often as that is worth,
   and only what changed is sent on, through the phone or over the watch's own Wi-Fi (see
   [BRIDGE.md](BRIDGE.md#what-it-serves)). The watch does not ask again by the clock. With reply
   notifications on, the phone also waits for the turn to end (`/api/wait`, `/api/push`).
5. **The chat's second page** (swipe left) shows the chat's tasks (`/api/tasks`), kept current the
   same way while it is open. The bridge reads them from the same session
   file: the task list from the task tool calls in it, and the background jobs (commands and helper
   agents) from the calls that ran in the background and the notes that report them finished
   ([BRIDGE.md](BRIDGE.md#tasks-and-background-jobs)).
6. **The chat's last page** (one more swipe) lists the other chats that lately replied, finished a
   turn or need you, to switch to one. It reads the `recent` list in `/api/home`, which the watch
   already keeps current, so it asks for nothing of its own. Which chats you have seen is kept on
   the watch (when you last had each open).

## Pairing

The watch app is where the bridge's address, token and pin live; the phone app is handed them by the
watch with its requests. Pairing is the only way to put them on the watch (nothing is typed there),
and it needs no adb:

1. The bridge's setup page (`GET /setup/pairing`, reachable only from the bridge computer itself,
   from a browser the page was opened in with the key in `~/.cuffcode/setup-key`)
   makes a link, `cuffcode://pair?url=<address>&token=<token>&pin=<pin>`, and draws it as a QR code.
   The address is `https://` (plain http is refused); the pin is the SHA-256 of the bridge's https
   key, in every code whatever the address.
2. The phone app scans the code (Google's code scanner), or takes the link pasted or opened. It
   asks the bridge for `/api/settings` with the token, held to the pin (a different key stops the
   pairing before the token is sent), to say whether it can reach it and whether its `version` is the
   app's own (the whole product has one version: [BRIDGE.md](BRIDGE.md#versions-and-updating)), then sends the link itself,
   `{"link": "cuffcode://pair?..."}`, to the watch as a Wear OS request on `/cuff-code/pair`.
3. The watch app's listener (`DoneListener`) parses the link with the same parser the phone used
   (`BridgeUrl.Link.parse`: an https address, a token and a pin, all three), saves them in its
   settings (`Settings.pair` takes nothing but a parsed link) and
   answers `{"ok": true}`, which the phone shows as "Paired". From then on every message the watch
   sends the phone with the address and token carries the pin too, and the phone keeps it with the
   address (`Bridge.kt`); every connection either app opens to the bridge goes through
   `BridgeTls.kt`, which accepts that key and nothing else.

Only the watch app and the phone app built with the same key can use that path, and the token
travels only over the Wear OS link. Without the phone, `adb shell am start ... --es link "'cuffcode://pair?...'"`
carries the same pairing link ([SETUP.md](SETUP.md#pair-with-adb-instead)), parsed by the same code
(`BridgeUrl.Link.parse`); no address, token or pin is taken on its own, on any path. The watch app is
exported, so any app on the watch could send the same command: nothing is saved until a screen on
the watch has shown the address it names and the start of the pin (never the token) and you tapped Pair. Getting the watch app onto the watch is a
separate matter that does need developer options ([SETUP.md](SETUP.md#install-on-the-watch)).

Addresses are checked by one small parser in each app (`BridgeUrl.kt`; the apps share no code, so
the two copies are identical and a test fails if they differ). It takes the address apart rather than
matching a pattern: a scheme, a host, an optional port, no user name or path; a pairing
(`BridgeUrl.pairing`) has to be https, with a token and a pin. The pin is checked by `BridgeTls.kt`,
kept identical in both apps the same way, which refuses plain http and a missing pin before
connecting. The phone
app relays the watch's requests only to the bridge the watch last named in pairing, the check for
replies, the live sync or a wait (`Bridge.kt`); it is not a proxy for other addresses.

At rest, the token is encrypted in both apps with an AES-GCM key held in the Android Keystore
(`SecretPrefs.kt`, platform APIs only). An older plain value is sealed the first time it is read,
opened values are kept in memory so no request waits for the keystore, and where the keystore is
unusable the value stays plain as before.

## Background helpers and their limits

Claude can hand long work (a build, edits across many files) to helper agents that run in the
background, end its turn, and report back when they finish, so you can keep talking. A hook,
`bridge/workers.js`, runs before each helper starts in every Claude session on the computer
(added by the bridge to its own chats, and by the cuff-code plugin to the Claude app and
terminals). It refuses one more than the number allowed at once (counted from the chat's
transcript, plus helpers allowed a moment ago that it doesn't show yet, each call once even where
both copies of the hook run), and lowers a helper's model and
effort to the ceiling set on the watch (Settings, or a chat's own Model screen), unless you asked
Claude for a stronger one. It skips Claude Project threads, which follow their project's own
rules for helpers. Its reports show under **Helpers** (in the chat's model menu) on the watch, not in the chat; the helpers a chat has running, and its other background jobs, are on the chat's second page.
The plugin's hooks are listed in [BRIDGE.md](BRIDGE.md#the-cuff-code-plugin-and-its-hooks).

## Permission prompts

The plugin's `PermissionRequest` hook (`hooks/permission-request.js`) runs when a session on the
computer is about to ask for permission. It posts the request to the bridge
(`/api/permission/ask`) and waits. The bridge hands it to the phone's push link like a new reply,
the phone passes it to the watch (`/cuff-code/permission`), and the watch shows a notification
with **Allow** and **Deny**. The answer goes back through the phone to the bridge
(`/api/permission/answer`) and to the hook, which tells the session. The prompt also shows on the
computer, and in its chat on the watch: the bridge sends the prompt a session is blocked on with
the chat's messages (`GET /api/messages`, `permission`) and marks the chat `permission` in the home
list, so the watch shows the prompt and its answers in the chat and *Waiting for permission* in the
lists. An answer there goes to the same `/api/permission/answer` (it can also pick one of the
"don't ask again" choices the prompt offers, which the hook hands back to Claude Code). The first answer
wins, and however the prompt ends the bridge has the watch take its notification down. With no
answer in time, or no bridge, the hook says nothing and the session asks at the computer as usual.
Details and settings:
[BRIDGE.md](BRIDGE.md#permission-prompts); on the watch:
[GUIDE.md](GUIDE.md#permission-requests).

A question dialog (`AskUserQuestion`) reaches the same hook but is not a permission prompt: it gets no
Allow, comes to the watch as a question, and is answered by tapping, the answer going to the bridge
(`/api/session/answer`) and from it to the waiting hook, which hands it to the session as the dialog's
answer: [BRIDGE.md](BRIDGE.md#answering-a-sessions-question-from-the-watch).

## Dictation

The audio takes the shortest way to the bridge that works, chosen when the dictation opens (the
microphone is already recording; what it hears meanwhile is kept and sent first, in order):

1. **Direct, over the watch's own Wi-Fi** (`direct-wifi`): when the watch is on Wi-Fi (or the phone
   isn't used: *Settings, Bridge setup, Connection* set to *Watch Wi-Fi / LTE*) and the bridge answers
   there. The watch streams to
   `POST /api/transcribe` itself; no phone, Bluetooth or Google cloud in between. The watch keeps its
   Wi-Fi radio out of power-save for the dictation.
2. **Through the phone, nearby** (`phone-bt`): the Data Layer channel over Bluetooth, as below.
3. **Through the phone, only reached via Google's cloud** (`phone-cloud`): the same, with the
   Bluetooth link down. Every write goes there and back, and the audio stalls for seconds in bursts,
   so it is the last resort.

If the direct stream can't be opened (the bridge doesn't answer from the watch's network, wrong
token, no speech server) the phone is used within the same dictation, with the audio kept so far
intact; a bridge that didn't answer isn't asked again for two minutes. A direct stream that drops
partway behaves as a dropped channel does: what was heard is kept on the check screen. When no way
works (the speech server isn't ready after 30 seconds, no phone is connected, the phone can't reach
the server, or the channel stays closed after 30 seconds of audio), the watch hands over to its own
speech recogniser, by itself, and to the keyboard where it has none. A message is recorded for up to 5
minutes; then it stops as if you had tapped **Stop and edit**. Which way was
taken is in the watch's log (tag `cuffcode:mic`): `plan=` on the start line, then
`route=direct-wifi|phone-bt|phone-cloud open after=...ms` when it opened.

The picture below is the phone route; the direct one is the same exchange with the watch sending the
`POST` itself (chunked, `Authorization: Bearer <token>`, `?pause=`) and reading the lines from its reply.

```mermaid
sequenceDiagram
  participant W as Watch
  participant P as Phone
  participant B as Bridge
  participant S as Speech server (8791)
  W->>P: Opens a Data Layer channel, /cuff-code/transcribe
  P->>B: POST /api/transcribe?pause=2 (chunked, left open)
  B->>S: First line: settings (pause, voice match on/off, strictness)
  loop while you speak, 0.2 s of audio at a time
    W->>P: 16 kHz mono 16-bit audio
    P->>B: same
    B->>S: same
    S-->>B: {"partial": "words so far", "at": audio ms read}, {"voice": true/false, "at": block end ms}
    B-->>P: same lines
    P-->>W: same lines (shown live)
  end
  W->>P: You tap Send: the audio ends
  P->>B: last chunk
  B->>S: half-close
  S-->>W: {"text": "the finished message"} (through bridge and phone)
  W->>P: The message itself, as an ordinary send
```

Inside the speech server, each piece of audio goes through these, in order:

1. **Voice match** (only when it's on and a voiceprint exists): each half second is compared with
   your voiceprint; audio that isn't you becomes silence before Whisper hears it. The watch is told
   which parts were you, so other voices don't hold off its silence timers. A short opening word that
   just misses the bar is judged once more together with the confident speech right after it
   ([BRIDGE.md](BRIDGE.md#speech-servers)).
2. **Silero VAD** drops stretches with no speech, as Whisper invents words ("Thank you") from
   silence or room noise.
3. **Whisper** turns speech into words. Speech is cut into parts at pauses. The part you're speaking
   is re-read about five times a second for the live text; once a pause ends it, it is re-read
   carefully (beam search) in the background and swapped in.
4. **Punctuation and capitals** are redone over the whole message each time it changes: Whisper
   puts a full stop at every pause; this model sees the sentences whole.

## Reading replies aloud

The watch's own voice needs nothing from the computer. With **Use computer voice** on, the watch
asks the bridge for each paragraph (`/api/speech`); the bridge starts the Tontaube server in WSL if
it isn't running, and passes the audio back as Opus, in pieces, while the rest is still being
made. If the computer voice can't be reached, the watch's own voice reads.

The watch reads one message at a time (`Reader`, with its place kept in `Playlist`), so a reading can be
paused, resumed and skipped like a media player's tracks. Pause keeps the place: the sound's
position (the audio track's playback head for the computer voice, turned into a place in the text by the
reading's length, which the bridge sends as `frames` as soon as its voice has made all of it, else by the
voice's usual speed; for the watch's voice, the start of the piece the engine is on, the text going to it a
sentence at a time, since not every engine says which word it is at) is taken back to the start of its
sentence, or in a long sentence to the part of it the sound was in, and resuming asks for the text from
there, a new reading like any other. Previous goes back over the messages read and, before them, the chat's
earlier replies: the chat hands the reader those it has heard to their end when it opens, when the app
comes back in front (leaving it forgets the messages read) and when a reading is started from a message.
Reading aloud is also a platform
`MediaSession` (`ReadAloudSession`): a headset's or earbuds' media keys and the system's media controls reach
it, active while a message is read or paused and for a minute after. It posts no notification of its own,
so it never competes with the ongoing notice below; the watch's media controls show it by themselves.

## The always-on notices

Two notices stay up while they are needed, and only then. Each says what it is there for, and goes the
moment that ends.

**On the watch: conversation mode's ongoing activity** (the small status icon; `Waiting.kt`, decided in
`Ongoing.kt`, tested in `OngoingTest` and `WaitingTest`). With the screen dimmed, the watch keeps an app
that has an ongoing activity in front, instead of sending it back to the watch face after a while. Going
back would stop what conversation mode is doing: leaving the chat pauses a reading, and the dictation
screen stops recording when it is stopped. It shows only in conversation mode, and is worked out afresh
from the app's state each time that changes:

| State | Shown | Why (what breaks without it) | Says |
| --- | --- | --- | --- |
| The microphone is open on the dictation screen | Yes | The screen dims while you speak; sent back to the watch face, the dictation screen is stopped and recording ends mid-answer. | *Listening for you* |
| The dictation screen is up, the microphone not open yet | Yes | As above: it opens at once, or once its permission is answered. | *Opening the microphone* |
| The microphone has closed, the computer is writing down the last words | Yes | The finished text is sent from this screen; stopped, it would wait until you came back. | *Writing down what you said* |
| The text is on the dictation screen, waiting for a touch to send | Yes | The text you said is only on that screen. Whether it is needed here is not yet checked on a watch. | *Your message is ready to send* |
| The dictation stopped on an error | No | Nothing is recorded or kept: going back to the watch face loses nothing. | |
| A reply is being read aloud (or a chat, from a message you long-pressed) | Yes | Leaving the chat pauses the reading: it would be cut off as the watch went back. | *Reading the reply* |
| You paused the reading of a reply (the playback controls, or a headset's key) | Yes | Resuming reads on from the sentence it paused in, in the chat; it would be lost if the watch went back meanwhile. A pause left for ten minutes ends the reading, and the notice with it. | *Reading paused* |
| The app reads out a short line, such as *Conversation mode on* | No | It is over in a moment and is not a reply; nothing is lost if the watch goes back meanwhile. (Where the computer voice is still loading, the reader can wait minutes on it: shown, it said *Reading the reply* all that while.) | |
| The reading paused less than 30 seconds ago (more of the reply may come) | Yes | The next part of the reply is read in the chat; it would not be if the app had gone back between parts. | *Waiting for more of the reply* |
| A reply to what you said is awaited (or Claude is working when conversation mode is turned on) | Yes | The chat must still be in front, dimmed, when the reply comes, to read it there with the screen left dim (`DoneListener`); otherwise only a full-screen notification can bring it back, which Android 14 and later may refuse. | *Waiting for the reply* |
| A reply is awaited and you left the app (watch face, another app) | Only if the phone will say when the reply has come (reply notifications on, through the phone) | Nothing needs the app in front then; the notice is a way back to the chat (tap the icon). Without the phone's word nothing would ever end the wait, so it is not shown. | *Waiting for the reply* |
| Left the app, nothing awaited | No | Reading stops and the microphone closes on leaving anyway. | |
| The screen awake, nothing of the above | No | The app is already in front. | |
| Conversation mode off | No | Nothing is read aloud or dictated with the screen dim. | |
| Notifications not allowed (Android 13 and later) | Never posted | Android drops it. Turning conversation mode on asks for them (below). | |

What comes first when more than one holds: the dictation screen, then a reading, then a paused reading,
then the wait, then the pause after a reading. Leaving the app is noticed as one of its screens stops with the screen on and
none of the others is up (going from the chat to the dictation screen and back is not leaving: the new
screen is up before the old one stops). It is acted on at once: moments after nothing of the app shows,
Wear OS freezes its process, and a look put off until later never happens. A chat blocked
on a permission prompt (*Waiting for permission* in the chat and the lists) still counts as Claude working
here, so the notice says *Waiting for the reply*; a separate line for it would go in `Ongoing.of`.

The notice is a notification, so on Android 13 and later it needs the notifications permission, which the
app otherwise asks for only when reply notifications are switched on. Turning conversation mode on (a long
press on Reply) asks for it when it is missing (`NoticePermission.kt`, tested in `NoticePermissionTest`): the
first time, and again on a later turning-on while Android would still show the question (after one
refusal); not at all once Android stops showing it, and never at app start or for conversation mode left
on from before. Conversation mode turns on whatever the answer. Granted, the notice goes up at once for
whatever needs it; refused, the watch says *Without notifications, the watch may leave the chat when the
screen dims.*

It used to say *Listening* when the microphone was closed: the dictation screen set it whenever it came
to the front, whatever it showed (the text to check, an error), and it stayed for half a minute after
the screen closed. Its "reading" flag made a later *Reading the reply* stay instead of *Waiting for the
reply* and the other way round. A wait also stayed up for good when the message or a tapped answer
didn't go, or when conversation mode was turned off: these now end it.

**On the phone: the foreground notice** (`VoiceKeepAlive.kt`, tested in `VoiceKeepAliveTest`). In the
background Android freezes the phone app seconds after it last did something; a foreground service
isn't frozen. It is silent and of the lowest importance, in the *Voice messages* channel.

| State | Shown | Why (what breaks without it) | Says |
| --- | --- | --- | --- |
| A voice message is being relayed from the watch to the computer | Yes | Frozen partway, the message is cut off mid-sentence. Whether notification access alone would keep the relay going is not yet checked on a phone, so it shows with it too. | *Relaying a voice message from the watch* |
| The watch app is in front and the phone has no notification access | Yes | The request held open to the bridge for the watch's screen (`SyncLink.kt`) freezes, and the watch's screen stops updating. | *Keeping the watch's screen up to date* |
| The watch app is in front, notification access granted | No | The notification listener keeps the app running. | |
| Neither | No | | |

## The models

All of them run on the bridge computer. None sends audio or text anywhere else.

The models are downloaded by you, from their publishers, under their own licences. Where each comes
from, its licence, its restrictions and the credit lines its authors ask for are in
[MODELS.md](MODELS.md).

| Model | Job | Runs on | Where it comes from | Downloaded to |
| --- | --- | --- | --- | --- |
| **Whisper distil-small.en** ([faster-whisper](https://github.com/SYSTRAN/faster-whisper), CTranslate2) | Dictation: speech to words | NVIDIA graphics card (about 0.5 GB of its memory, ~0.15 s a pass); the CPU without one | Hugging Face, `Systran/faster-distil-whisper-small.en` | Hugging Face cache (`%USERPROFILE%\.cache\huggingface`), on first start |
| **Silero VAD** | Dictation: finds where speech is | CPU | Bundled with faster-whisper | Nothing to download |
| **punct_cap_seg_en** ([punctuators](https://github.com/1-800-BAD-CODE/punctuators), ONNX) | Dictation: punctuation and capitals for the live and final text | CPU, ~45 ms | Hugging Face, `1-800-BAD-CODE/punct_cap_seg_en` (now also named `1-800-BAD-CODE/punctuation_fullstop_truecase_english`) | Hugging Face cache, on first start |
| **CAM++** (WeSpeaker, VoxCeleb, ONNX through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)) | Voice match: a voiceprint of your voice, and a score for each half second | CPU, ~25 ms | Hugging Face, `csukuangfj/speaker-embedding-models` (sherpa-onnx's export), ~29 MB | `bridge\stt\models\` (a release install: `%LOCALAPPDATA%\cuff-code\stt\models\`), the first time voice match is used |
| **Tontaube V1.1** ([Tontaube](https://github.com/craitech/tontaube)) | Reading replies aloud: the *Natural* model, every voice and speaking style | NVIDIA graphics card, about 6 GB free; or the CPU (*Natural (CPU)*, `LITE_DEVICE=cpu`, about real time) | Hugging Face, `TontaubeAI/TontaubeV1.1-int4`, at the commit in `bridge/tts/models.json` (the bridge passes it when it starts the server) | Inside the `tontaube` WSL distro, on first start |
| **Tontaube Flash** | Reading replies aloud: the *Flash* model, one voice; also stands in when the graphics card is busy | CPU | Hugging Face, `TontaubeAI/TontaubeV1.1-Flash`, at the tag the server names (it cannot be given a commit) | Inside the `tontaube` WSL distro |

The two speech servers are separate. **Speech to text** (the first four) is a Windows Python
program in `bridge\stt`; the bridge starts it when Dictation is set to Computer on the watch (or at the next dictation, if it was stopped since) and keeps it running.
**Text to speech** (Tontaube) runs in its own WSL distro; the bridge starts it when conversation mode
needs it and stops it after 10 minutes without use (Flash or Natural (CPU), when picked, stays up).

## Files the speech parts keep

| File | What |
| --- | --- |
| `%USERPROFILE%\.cuffcode\voiceprint.npy` | Your voiceprint, from the sample you recorded on the watch. Delete it to start over. |
| `%USERPROFILE%\.cuffcode\voicematch.json` | Voice match on or off, and its strictness. |
| `%USERPROFILE%\.cuffcode\stt.log` | Each Whisper pass and voice-match score, for looking into a bad transcript. Trimmed at 2 MB. |
| `%USERPROFILE%\.cuffcode\voice.json` | The computer voice, speaking style and model picked on the watch. |

## Internal names

These are the identifiers, so you can find them:

| Name | Where |
| --- | --- |
| `dev.cuffcode` | The Android package and application id of both apps, the Kotlin source folders, and the log tag `CuffCode`. |
| `cuffcode://pair` | The pairing link the setup page makes and the phone app opens. |
| `/cuff-code/...` | The Data Layer paths the watch and phone use to talk. |
| `~/.cuffcode` | The bridge's state folder (`%USERPROFILE%\.cuffcode` on Windows). |
| `CUFF_*` | The bridge's settings (environment variables, or keys of `config.json`); `CUFF_STATE_DIR` moves the state folder. The setup page's header is `X-Cuff-Setup`. |
| `cuff-code` | The Claude Code plugin's id and its marketplace's name (`claude plugin install cuff-code@cuff-code`). |
| "Cuff Code bridge (LAN)", "Cuff Code bridge" | The firewall rule the installer makes and the logon task the docs make. `uninstall.ps1` and the doctor find them by these names. |
| `[Typed by the user on their watch, relayed by the Cuff Code bridge]` | The line the bridge puts before a message typed on the watch, so Claude (and your `CLAUDE.md` rule) can tell it from your own typing. |
| `CuffCode`, `cuff-code-apks` | The Gradle project name and the CI artifact name. |
