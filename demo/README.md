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
(on the graphics card: set the voice to Natural in the app, run `node voice.js`, then set it back). Keith (conversational) tells
the story until the voice tour on the Voices screen; there Nora (conversational) and Daniel (agentic) introduce themselves as
they are tapped, and Daniel goes on. The dictated request is Hannah. Each line is made with two seeds and the briefer take is
kept; the style controls are `rate` 3 and `pitch_range` 4 (of the server's `/controls`), temperature 0.9.
`src/durations.json` holds each line's length in seconds. The Voices screen's pick list is a stand-in in `android/DemoFrames.kt`,
in front of the guide's pretend bridge.

`src/Demo.tsx` keeps each scene (footage, still or drawn diagram, caption, narration) in `SCENE_DEFS`; `FULL` lists the scenes of the
full video, and `makeDemo(ids)` / `totalFor(ids)` build a shorter cut from any list of them (register it in `src/Root.tsx`).
Lines never overlap: a line waits for the one before it, and may run on into the next scene.

```sh
npm install
npm run studio   # preview and adjust in the browser
npm run render   # out/cuff-code-demo.mp4
```

The scenes, captions and narration are in `src/Demo.tsx`. After a watch screen changes, record and render again.
