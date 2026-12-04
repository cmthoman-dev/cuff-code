# Demo video

A short demo of Cuff Code, rendered with [Remotion](https://www.remotion.dev). It is not part of the apps
or the bridge and nothing in them depends on it.

The watch screens are the guide's pictures (`docs/guide/screens/`, drawn by the app's screen tests from
made-up chats), copied into `public/screens/` before each render. The narration in `public/voice/` was
made with the app's own read-aloud voice: the `a*` lines in Flash, the `b*` lines in Natural, so the
voice changes on the Model screen. `src/durations.json` holds each line's length in seconds.

```sh
npm install
npm run studio   # preview and adjust in the browser
npm run render   # out/cuff-code-demo.mp4
```

The scenes, captions and taps are in `src/Demo.tsx`. After redrawing the guide's pictures, render again.
