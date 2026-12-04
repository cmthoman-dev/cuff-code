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

The narration in `public/voice/` is made with the app's own read-aloud voice server by `voice.js`. The `a*`
lines are in Flash (the first half, on the CPU). From the first voice picked on the Voices screen, the
voices are Natural (on the graphics card): `t1` to `t3` are Nora (conversational), Nora (agentic) and Daniel
(agentic) introducing themselves as they are tapped, and the `b*` lines go on in Daniel's voice. `u1` is
the dictated request, in another Natural voice (Hannah, conversational). Natural lines use the style controls
(`rate` 3 and `pitch_range` 4 of the server's `/controls`) and a fixed seed, so they come out the same each
time. `src/durations.json` holds each line's length in seconds, and the scenes wait for one line to finish
before the next. To make them again, set the voice to Flash (or Natural) in the app and run `node voice.js flash`
(or `node voice.js natural`) while that server is up; then set the voice back.

```sh
npm install
npm run studio   # preview and adjust in the browser
npm run render   # out/cuff-code-demo.mp4
```

The scenes, captions and narration are in `src/Demo.tsx`. After a watch screen changes, record and render again.
