# Demo video

A short demo of Cuff Code, rendered with [Remotion](https://www.remotion.dev). It is not part of the apps
or the bridge and nothing in them depends on it.

The footage is the real watch app, driven by scrolls and taps against the guide's pretend bridge and
made-up chats, and saved frame by frame by `android/DemoFrames.kt` (compiled into the app's tests only
with `-Pdemo`). Record it before rendering, from the repository's root:

```sh
./gradlew :app:recordRoborazziDebug -Pdemo --tests dev.cuffcode.DemoFrames
```

Each clip lands in `public/frames/<clip>/`, with `<clip>.json` (its length and where each tap is, for the
fingertip drawn over it). Dictation needs a microphone, so it is shown with the guide's pictures, copied
into `public/screens/` before each render.

The narration in `public/voice/` is made by `voice.js` with the app's own read-aloud voice server, in the Natural voice
(on the graphics card; set the voice to Natural, run `node voice.js`, then set it back). The story is told by Graham
(`g*`, conversational) until the voice tour on the Voices screen; there Nora (`t1`, conversational) and Daniel (`t3`, agentic)
introduce themselves as they are tapped, and Daniel goes on (`d*`). `u1` is the dictated request, in another voice (Hannah).
Each line is made with two seeds and the briefer take is kept; the style controls are `rate` 3 and `pitch_range` 4 (of the
server's `/controls`), temperature 0.9. `src/durations.json` holds each line's length in seconds; scenes place the lines
so that they never overlap, and a line may run on into the next scene. The Voices screen's pick list is a stand-in in
`android/DemoFrames.kt`, in front of the guide's pretend bridge.

```sh
npm install
npm run studio   # preview and adjust in the browser
npm run render   # out/cuff-code-demo.mp4
```

The scenes, captions and narration are in `src/Demo.tsx`. After a watch screen changes, record and render again.
