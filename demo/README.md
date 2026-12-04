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
into `public/screens/` before each render. The narration in `public/voice/` was
made with the app's own read-aloud voice: the `a*` lines in Flash, the `b*` lines in Natural, so the
voice changes when another voice is picked. `src/durations.json` holds each line's length in seconds.

```sh
npm install
npm run studio   # preview and adjust in the browser
npm run render   # out/cuff-code-demo.mp4
```

The scenes, captions and narration are in `src/Demo.tsx`. After a watch screen changes, record and render again.
