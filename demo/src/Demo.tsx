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
const CUT = 8; // frames two scenes overlap, fading one into the next

type Tap = { frame: number; x: number; y: number }; // x, y in the 480 px screen
type Footage = { frames: number; taps: Tap[] };
type Line = { id: string; at: number }; // a narration line, starting at a frame of its scene

// Footage: the real watch app, recorded frame by frame by demo/android/DemoFrames.kt.
// Stills: the guide's pictures, for dictation (it needs a microphone, so it isn't recorded).
type Scene = { caption: string; lines: Line[] } & (
  | { clip: string; footage: Footage }
  | { stills: { screen: string; from: number }[]; taps: Tap[] }
);

// a* lines are read in the Flash voice, b* in the Natural voice: the switch comes with the tap on Arthur.
const SCENES: Scene[] = [
  { clip: 'browse', footage: browse, caption: 'Claude Code, on your wrist.', lines: [{ id: 'a1', at: 12 }] },
  { clip: 'chat', footage: chat, caption: 'Catch up on any session', lines: [{ id: 'a2', at: 10 }] },
  {
    stills: [{ screen: 'dictation-listening', from: 0 }, { screen: 'dictation-review', from: 84 }],
    taps: [{ frame: 132, x: 240, y: 254 }],
    caption: 'Talk the change through', lines: [{ id: 'a3', at: 8 }, { id: 'a4', at: 92 }],
  },
  { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'a5', at: 8 }] },
  { clip: 'voice', footage: voice, caption: 'Replies, read aloud', lines: [{ id: 'a6', at: 30 }, { id: 'b1', at: 246 }] },
  { clip: 'answer', footage: answer, caption: 'Answer its questions with a tap', lines: [{ id: 'b2', at: 14 }] },
  { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'b5', at: 60 }] },
];
const END_LINE = 'b6';

const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);
const own = (s: Scene) => ('clip' in s ? s.footage.frames : 170);
// A scene lasts as long as its footage, or until its last line has been said, whichever is longer.
const sceneLen = (s: Scene) => Math.max(own(s), ...s.lines.map((l) => l.at + dur(l.id) + 14));

const starts: number[] = [];
let at = 0;
for (const s of SCENES) { starts.push(at); at += sceneLen(s) - CUT; }
const END_START = at;
const END_LEN = 12 + dur(END_LINE) + 60;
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

const switchAt = (() => {
  const i = SCENES.findIndex((s) => s.lines.some((l) => l.id === 'b1'));
  return starts[i] + SCENES[i].lines.find((l) => l.id === 'b1')!.at;
})();

const VoiceChip: React.FC = () => {
  // Which voice is reading, so the switch is seen as well as heard.
  const f = useCurrentFrame();
  if (f >= END_START) return null;
  const natural = f >= switchAt;
  const pop = natural ? spring({ frame: f - switchAt, fps: FPS, config: { damping: 12 } }) : 1;
  return (
    <div style={{
      position: 'absolute', right: 80, top: 60, padding: '12px 26px', borderRadius: 40, fontSize: 26,
      color: C.text, background: C.surface, border: `2px solid ${natural ? C.accent : '#4a3c35'}`,
      transform: `scale(${0.9 + 0.1 * pop})`, fontFamily: FONT,
    }}>
      <span style={{ color: C.dim }}>Voice · </span>{natural ? 'Natural' : 'Flash'}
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
        <Sequence key={i} from={starts[i]} durationInFrames={sceneLen(s)} layout="none">
          <Screen s={s} len={sceneLen(s)} />
        </Sequence>
      ))}
    </Watch>
    {SCENES.map((s, i) => (
      <Sequence key={'c' + i} from={starts[i]} durationInFrames={sceneLen(s)}>
        <Caption text={s.caption} len={sceneLen(s)} />
      </Sequence>
    ))}
    {SCENES.flatMap((s, i) => s.lines.map((l) => (
      <Sequence key={l.id} from={starts[i] + l.at}><Audio src={staticFile(`voice/${l.id}.wav`)} /></Sequence>
    )))}
    <VoiceChip />
    <Sequence from={END_START} durationInFrames={END_LEN}>
      <EndCard />
      <Sequence from={12}><Audio src={staticFile(`voice/${END_LINE}.wav`)} /></Sequence>
    </Sequence>
  </AbsoluteFill>
);
