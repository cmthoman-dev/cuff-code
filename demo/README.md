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
(on the graphics card: set the voice to Natural in the app, run `node voice.js [ids]`, then set it back). Casting: Keith (conversational)
tells the story until the voice tour on the Voices screen; there Daniel (agentic) introduces himself first and Nora (conversational) is
picked last, and Nora narrates the rest. Hannah is you, dictating and answering; William reads Claude's replies in the
conversation-mode scene (a male voice used nowhere else; picked from the server's list by name and style, not by ear). The on-screen label says who is speaking: Narrator, You, Claude or Voice. Each line is made with two seeds and the briefer take is kept, with the silence at both ends cut off; the style
controls are `rate` 3 and `pitch_range` 4, temperature 0.9. `src/durations.json` holds each line's length in seconds. The Voices
screen's pick list is a stand-in in `android/DemoFrames.kt`, in front of the guide's pretend bridge.

The closing line is `d4` ("Build conversationally, off the cuff, on the go."); `TAGLINE` in `src/layout.ts` switches to the shorter `d4b`
("Build conversationally, off the cuff."). The end card prints whichever is spoken.

The picture follows the words. `words.py` finds when each word of every line starts and writes `src/words.json`: the voice server
gives no word times, so each line is heard back by the dictation model (Whisper, on the CPU) and its word times are matched to the
script. Run it with the dictation server's Python after making or changing a line (`../bridge/stt/.venv/Scripts/python words.py [ids]`).
`levels.js` measures how loud each line is and writes `src/levels.json`, so that no voice is louder than another (`node levels.js`).
Hannah's lines appear on the watch word by word. The
dictation's listening screen is the guide's picture with its text covered and the words drawn in its place; the dimmed voice-mode
conversation and the ring tour are drawn in `src/Demo.tsx` too, in the app's dimmed style (docs/GUIDE.md, Voice mode) and on the
guide's picture of a chat. Everything else is footage of the real app.

Music: "Loopster" by Kevin MacLeod, from [incompetech.com](https://incompetech.com) (funk, 108 BPM). It is not kept in git
(`public/music/*.wav` is ignored): `node fetch-music.js` downloads it and levels it to -23 LUFS as `public/music/track-loopster.wav`
with the ffmpeg that comes with Remotion, and `node render.js` runs that if the file is missing. The track (about three minutes) is
shorter than the video, so `music.js` loops it into `public/music/bed-loopster.wav`, as long as the video: it goes back 48 bars from
where the track is playing the same phrase again, and it starts the track where its own ending will land on the video's last second.
`Demo.tsx` fades it in and ducks it under each narrated line. After the render, `render.js` turns the whole sound up towards
-16 LUFS, by one amount and no further than keeps its peaks under -1.5 dB.

Licence, from <https://incompetech.com/music/royalty-free/licenses/> (and the site's `llms.txt`, which links the catalogue at
<https://incompetech.com/music/royalty-free/pieces.json>): Creative Commons Attribution 4.0
(<https://creativecommons.org/licenses/by/4.0/>), free for any use, commercial too, with credit. The end card prints it:
`"Loopster" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0`. Keep that credit wherever the video
is shown. Set `MUSIC` in `src/Demo.tsx` to `null` for no music.

`src/layout.ts` keeps each scene (footage, still or drawn diagram, caption, narration, and a note of what is on screen) in
`SCENE_DEFS`; `FULL` lists the scenes of the full video, and `makeDemo(ids)` / `totalFor(ids)` (in `src/Demo.tsx`) build a shorter
cut from any list of them (register it in `src/Root.tsx`). A line starts at a frame of its scene, a few frames before a tap in the footage
(`tap`, `lead`), or so that it ends as a tap lands (`endTap`). Lines never overlap: a line waits for the one before it, and a picture
stays until its last line has been said.

What the picture does is cued to words (`wordAt(id, word)`, or a cue `[line, word, frames more or less]`): footage is held, stopped on a
frame (`pause`) or has a still stretch left out (`skip`) so that a tap or the end of a scroll lands on the word that names it; a
caption's lines come in as they are said (`subCue`); a row of the watch is outlined while it is talked about (`spots`); and each box of
a drawn diagram appears as it is named. One long line can have more than one picture: a scene with `len` ends where it says, and a
scene with no lines carries on under the line before it (the Updates page, then the swipe that opens it).

`node check-sync.js` checks all this: no line runs past its picture, no picture waits for its line, no highlight sits on moving
footage; and it lists every tap with the word said as it lands. `render.js` runs it first and stops if it finds something.

```sh
npm install
npm run studio        # preview and adjust in the browser
npm run render        # out/cuff-code-demo.mp4, plus the review aids below, in out/
node render.js <dir>  # the same, into another folder (about 40 minutes a pass, two passes; REMOTION_CONCURRENCY=12 uses more threads)
```

Review aids, made on each render (`npm run check` prints the sync check alone): `cuff-code-demo-review.mp4` (the video with the time, the line id and the scene id burned into a
corner), `cuff-code-demo-cues.md` (start and end, scene, line, voice, narration and what is on screen) and `cuff-code-demo.srt`
(`cues.js` makes the last two).

After a watch screen changes, record and render again.
