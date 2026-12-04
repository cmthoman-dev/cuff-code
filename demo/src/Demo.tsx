import React from 'react';
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import durations from './durations.json';
import browse from '../public/frames/browse.json';
import chat from '../public/frames/chat.json';
import answer from '../public/frames/answer.json';
import working from '../public/frames/working.json';
import voice from '../public/frames/voice.json';
import themes from '../public/frames/themes.json';

// The Clay theme, the watch's default (app/src/main/java/dev/cuffcode/CuffTheme.kt).
const C = { accent: '#D97757', light: '#F2B49C', surface: '#2A201C', bg: '#140E0B', text: '#F5EDE8', dim: '#B8A79E' };
const FONT = "'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif";

export const FPS = 30;
const CUT = 6; // frames two scenes overlap, fading one into the next

type Tap = { frame: number; x: number; y: number }; // x, y in the 480 px screen
type Footage = { frames: number; taps: Tap[] };
// A narration line: at a frame of its scene, or just after one of the footage's taps. It waits for the line before it to finish.
type Line = { id: string; at?: number; tap?: number };

// Footage: the real watch app, recorded frame by frame by demo/android/DemoFrames.kt.
// Stills: the guide's pictures, for dictation (it needs a microphone, so it isn't recorded).
type Scene = { caption: string; lines: Line[] } & (
  | { clip: string; footage: Footage }
  | { stills: { screen: string; from: number }[]; taps: Tap[]; frames: number }
);

const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);
const GAP = 2; // frames between one line and the next

// Dictation, cut to the words: it starts listening, you speak (u1, a voice that isn't the narrator's), the review comes up, send.
const D_SAY = 2 + dur('g3') + GAP;
const D_REVIEW = D_SAY + dur('u1') + 4;
const D_SEND = D_REVIEW + 22;

// One story: talk to Claude, it works, it asks, you answer, hear the reply. The first narrator is Graham (g*); the voice tour
// changes the voice: t1 is Nora and t3 Daniel, introducing themselves as they are tapped, and Daniel goes on (d*).
const SCENES: Scene[] = [
  { clip: 'browse', footage: browse, caption: 'Claude Code, on your wrist.', lines: [{ id: 'g1', at: 3 }] },
  { clip: 'chat', footage: chat, caption: 'Catch up on any session', lines: [{ id: 'g2', at: 0 }] },
  {
    stills: [{ screen: 'dictation-starting', from: 0 }, { screen: 'dictation-countdown', from: 5 }, { screen: 'dictation-review', from: D_REVIEW }],
    taps: [{ frame: D_SEND, x: 240, y: 254 }], frames: D_SEND + 6,
    caption: 'Talk the change through', lines: [{ id: 'g3', at: 2 }, { id: 'u1', at: D_SAY }, { id: 'g4', at: D_REVIEW + 2 }],
  },
  { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'g5', at: 0 }] },
  { clip: 'answer', footage: answer, caption: 'Answer its questions with a tap', lines: [{ id: 'g6', at: 0 }] },
  {
    clip: 'voice', footage: voice, caption: 'Hear replies in any voice',
    lines: [{ id: 'g7', at: 0 }, { id: 't1', tap: 0 }, { id: 't3', tap: 2 }],
  },
  { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'd1', at: 0 }] },
];
const END_LINE = 'd2';

const own = (s: Scene) => ('clip' in s ? s.footage.frames : s.frames);

// Where everything lands. Each scene lasts as long as its footage, or until its last line is said, whichever is longer;
// lines never overlap, so a line waits for the one before it.
const starts: number[] = [];
const placed: { id: string; at: number }[][] = []; // per scene, a line's frame within the scene
const lens: number[] = [];
let at = 0;
let spoken = -GAP; // absolute frame the last line ends
for (const s of SCENES) {
  starts.push(at);
  const taps = 'clip' in s ? s.footage.taps : s.taps;
  const here: { id: string; at: number }[] = [];
  for (const l of s.lines) {
    const want = l.tap !== undefined ? taps[l.tap].frame + 4 : l.at!;
    const when = Math.max(want, spoken + GAP - at);
    here.push({ id: l.id, at: when });
    spoken = at + when + dur(l.id);
  }
  placed.push(here);
  // A line can run on into the next scene: the next feature starts while it lands.
  const last = here[here.length - 1];
  const len = Math.max(own(s), last.at + Math.round(dur(last.id) * 0.55) + 4);
  lens.push(len);
  at += len - CUT;
}
const END_START = Math.max(at, spoken + GAP);
const END_LINE_AT = 2;
const END_LEN = END_LINE_AT + dur(END_LINE) + 20;
export const totalFrames = END_START + END_LEN;

const WATCH = 640; // screen diameter on the canvas

const Watch: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={{ position: 'absolute', left: 260, top: (1080 - WATCH) / 2, width: WATCH, height: WATCH }}>
    <div style={{
      position: 'absolute', inset: -34, borderRadius: '50%',
      background: 'radial-gradient(circle at 30% 25%, #5a5552, #2b2827 45%, #121110 100%)',
      boxShadow: '0 40px 90px rgba(0,0,0,0.65), inset 0 2px 3px rgba(255,255,255,0.25)',
    }} />
    <div style={{
      position: 'absolute', right: -58, top: WATCH / 2 - 42, width: 30, height: 84, borderRadius: 10,
      background: 'linear-gradient(90deg, #2b2827, #6a6460, #2b2827)',
    }} />
    <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', overflow: 'hidden', background: '#000' }}>
      {children}
    </div>
  </div>
);

const Screen: React.FC<{ s: Scene; len: number }> = ({ s, len }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  let src: string;
  if ('clip' in s) {
    // Past the end of its footage, a scene holds the last frame.
    const n = Math.min(Math.max(f, 0), s.footage.frames - 1);
    src = staticFile(`frames/${s.clip}/${String(n).padStart(4, '0')}.png`);
  } else {
    const still = [...s.stills].reverse().find((x) => f >= x.from) ?? s.stills[0];
    src = staticFile(`screens/${still.screen}.png`);
  }
  const taps = 'clip' in s ? s.footage.taps : s.taps;
  const scale = WATCH / 480;
  return (
    <AbsoluteFill style={{ opacity }}>
      <Img src={src} style={{ width: WATCH, height: WATCH }} />
      {taps.map((t, i) => <TapMark key={i} x={t.x * scale} y={t.y * scale} at={t.frame} />)}
    </AbsoluteFill>
  );
};

/** A fingertip: it comes down where the tap lands, presses, and lifts away. */
const TapMark: React.FC<{ x: number; y: number; at: number }> = ({ x, y, at }) => {
  const f = useCurrentFrame() - at;
  if (f < -6 || f > 16) return null;
  const o = interpolate(f, [-6, 0, 6, 16], [0, 0.9, 0.9, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const r = interpolate(f, [-6, 0, 4, 16], [44, 30, 26, 40], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return <div style={{
    position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%',
    background: `rgba(255,255,255,${o * 0.3})`, border: `3px solid rgba(255,255,255,${o})`,
  }} />;
};

const Caption: React.FC<{ text: string; len: number }> = ({ text, len }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: f - 4, fps, config: { damping: 200 } });
  const leave = interpolate(f, [len - CUT, len], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{
      position: 'absolute', left: 1060, top: 0, bottom: 0, width: 720, display: 'flex', flexDirection: 'column',
      justifyContent: 'center', opacity: enter * leave, transform: `translateY(${(1 - enter) * 30}px)`,
    }}>
      <div style={{ color: C.text, fontSize: 68, fontWeight: 650, lineHeight: 1.12 }}>{text}</div>
    </div>
  );
};

const lineAt = (id: string) => {
  const i = SCENES.findIndex((s) => s.lines.some((l) => l.id === id));
  return starts[i] + placed[i].find((l) => l.id === id)!.at;
};
const nora = lineAt('t1');
const daniel = lineAt('t3');

const VoiceChip: React.FC = () => {
  // Whose voice is reading, so the change is seen as well as heard.
  const f = useCurrentFrame();
  if (f >= END_START) return null;
  const switchAt = f >= daniel ? daniel : f >= nora ? nora : 0;
  const name = f >= daniel ? 'Daniel' : f >= nora ? 'Nora' : 'Graham';
  const pop = switchAt ? spring({ frame: f - switchAt, fps: FPS, config: { damping: 12 } }) : 1;
  return (
    <div style={{
      position: 'absolute', right: 80, top: 60, padding: '12px 26px', borderRadius: 40, fontSize: 26,
      color: C.text, background: C.surface, border: `2px solid ${switchAt ? C.accent : '#4a3c35'}`,
      transform: `scale(${0.9 + 0.1 * pop})`, fontFamily: FONT,
    }}>
      <span style={{ color: C.dim }}>Voice · </span>{name}
    </div>
  );
};

const EndCard: React.FC = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = spring({ frame: f, fps, config: { damping: 200 } });
  const b = spring({ frame: f - 18, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily: FONT, background: C.bg }}>
      <div style={{ opacity: a, transform: `translateY(${(1 - a) * 30}px)`, color: C.text, fontSize: 120, fontWeight: 700 }}>
        Cuff Code
      </div>
      <div style={{ opacity: b, color: C.light, fontSize: 52, marginTop: 10 }}>Build conversationally, on the go.</div>
      <div style={{ opacity: b, color: C.dim, fontSize: 30, marginTop: 50 }}>github.com/cmthoman-dev/cuff-code</div>
      <div style={{ opacity: b * 0.7, color: C.dim, fontSize: 22, marginTop: 70 }}>
        Unofficial. Not affiliated with or endorsed by Anthropic.
      </div>
    </AbsoluteFill>
  );
};

export const Demo: React.FC = () => (
  <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 50%, #2e211b 0%, ${C.bg} 65%)`, fontFamily: FONT }}>
    <Watch>
      {SCENES.map((s, i) => (
        <Sequence key={i} from={starts[i]} durationInFrames={lens[i]} layout="none">
          <Screen s={s} len={lens[i]} />
        </Sequence>
      ))}
    </Watch>
    {SCENES.map((s, i) => (
      <Sequence key={'c' + i} from={starts[i]} durationInFrames={lens[i]}>
        <Caption text={s.caption} len={lens[i]} />
      </Sequence>
    ))}
    {SCENES.flatMap((s, i) => placed[i].map((l) => (
      <Sequence key={l.id} from={starts[i] + l.at}><Audio src={staticFile(`voice/${l.id}.wav`)} /></Sequence>
    )))}
    <VoiceChip />
    <Sequence from={END_START} durationInFrames={END_LEN}>
      <EndCard />
      <Sequence from={END_LINE_AT}><Audio src={staticFile(`voice/${END_LINE}.wav`)} /></Sequence>
    </Sequence>
  </AbsoluteFill>
);
