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

The narration is in `lines.js`, made into `public/voice/` by `voice.js` with the app's own read-aloud voice server, in the Natural voice
(on the graphics card: set the voice to Natural in the app, run `node voice.js [ids]`, then set it back). Keith (conversational) tells
the story until the voice tour on the Voices screen; there Nora (conversational) and Daniel (agentic) introduce themselves as
they are tapped, and Daniel goes on. The dictated request is Hannah. Each line is made with two seeds and the briefer take is
kept, with the silence at both ends cut off; the style controls are `rate` 3 and `pitch_range` 4, temperature 0.9.
`src/durations.json` holds each line's length in seconds. The Voices screen's pick list is a stand-in in `android/DemoFrames.kt`,
in front of the guide's pretend bridge.

Music: nothing is kept in git (`public/music/*.wav` is ignored). `MUSIC` at the top of `src/Demo.tsx` picks the bed.

- `music.py` synthesises beds (`python music.py <name>`; `node render.js` makes the default if it is missing): `bed` (the default), `alt`,
  and `up1` to `up3`. Nothing is sampled, so no licence applies.
- `node fetch-music.js` downloads four tracks by Kevin MacLeod from [incompetech.com](https://incompetech.com) and levels them to
  -23 LUFS as `track-<name>.wav`: `track-loopster` (Loopster, funk, 108 BPM), `track-eternity` (Eternity, 100 BPM),
  `track-groundwork` (Groundwork, 102 BPM) and `track-funky-chunk` (Funky Chunk, 115 BPM). The catalogue is
  <https://incompetech.com/music/royalty-free/pieces.json> (each track's file is its title under `/music/royalty-free/mp3-royaltyfree/`).
  Licence, from <https://incompetech.com/music/royalty-free/licenses/> and the site's `llms.txt`: Creative Commons Attribution 4.0
  (<https://creativecommons.org/licenses/by/4.0/>), free for any use, commercial too, with this credit. When `MUSIC` is one of the
  tracks the end card prints it, so use the clean render only with that credit:
  `"<Title>" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0`.
  (FreePD, the first choice, has closed.) Track volume is set higher in `Demo.tsx` because they are levelled; they are all longer than the video.

`src/layout.ts` keeps each scene (footage, still or drawn diagram, caption, narration, and a note of what is on screen) in
`SCENE_DEFS`; `FULL` lists the scenes of the full video, and `makeDemo(ids)` / `totalFor(ids)` (in `src/Demo.tsx`) build a shorter
cut from any list of them (register it in `src/Root.tsx`). A line starts at a frame of its scene, a few frames before a tap in the footage
(`tap`, `lead`), or so that it ends as a tap lands (`endTap`). Lines never overlap: a line waits for the one before it, and may run
on into the next scene. Drawn diagrams reveal each step as its line starts.

```sh
npm install
npm run studio        # preview and adjust in the browser
npm run render        # out/cuff-code-demo.mp4, plus the review aids below, in out/
node render.js <dir>  # the same, into another folder
```

Review aids, made on each render: `cuff-code-demo-review.mp4` (the video with the time, the line id and the scene id burned into a
corner), `cuff-code-demo-cues.md` (start and end, scene, line, voice, narration and what is on screen) and `cuff-code-demo.srt`
(`cues.js` makes the last two).

After a watch screen changes, record and render again.
