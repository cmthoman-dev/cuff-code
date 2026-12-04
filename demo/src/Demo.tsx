import React from 'react';
import {
  AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing,
} from 'remotion';
import durations from './durations.json';

// The Clay theme, the watch's default (app/src/main/java/dev/cuffcode/CuffTheme.kt).
const C = { accent: '#D97757', light: '#F2B49C', surface: '#2A201C', bg: '#140E0B', text: '#F5EDE8', dim: '#B8A79E' };
const FONT = "'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif";

export const FPS = 30;
const LEAD = 12; // frames before a line starts
const TAIL = 16; // frames after it ends
const XFADE = 10; // frames screens overlap

type Tap = { x: number; y: number; at: number }; // in the 480 px screen, at a second into the line
type Scene = { screen: string; caption: string; lines: string[]; tap?: Tap };

// The story: the README's "build conversationally on the go", on the guide's made-up trail-map chats.
// a* lines are read in the Flash voice, b* in the Natural voice: the switch happens on the Model screen.
const SCENES: Scene[] = [
  { screen: 'home', caption: 'Claude Code, on your wrist.', lines: ['a1'] },
  { screen: 'chat-top', caption: 'Catch up on any session', lines: ['a2'] },
  { screen: 'dictation-listening', caption: 'Say what you want changed', lines: ['a3'] },
  { screen: 'dictation-review', caption: 'Check it, then send', lines: ['a4'], tap: { x: 240, y: 254, at: 1.3 } },
  { screen: 'chat-working', caption: 'Claude keeps working on your computer', lines: ['a5'] },
  { screen: 'voices', caption: 'Replies, read aloud', lines: ['a6', 'b1'], tap: { x: 240, y: 210, at: 3.4 } },
  { screen: 'chat-question', caption: 'It tells you when it needs you', lines: ['b2'] },
  { screen: 'chat-cards', caption: 'Follow the plan, step by step', lines: ['b3'] },
  { screen: 'chat-reply', caption: 'Hear the result', lines: ['b4'] },
  { screen: 'themes', caption: 'Six colour themes', lines: ['b5'] },
];
const END_LINE = 'b6';

const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);
const sceneLen = (s: Scene) => LEAD + s.lines.reduce((n, l) => n + dur(l) + 6, 0) + TAIL;

const starts: number[] = [];
let at = 0;
for (const s of SCENES) { starts.push(at); at += sceneLen(s) - XFADE; }
const END_START = at;
const END_LEN = LEAD + dur(END_LINE) + 60;
export const totalFrames = END_START + END_LEN;

const WATCH = 640; // screen diameter on the canvas

const Watch: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={{ position: 'absolute', left: 260, top: (1080 - WATCH) / 2, width: WATCH, height: WATCH }}>
    {/* bezel */}
    <div style={{
      position: 'absolute', inset: -34, borderRadius: '50%',
      background: 'radial-gradient(circle at 30% 25%, #5a5552, #2b2827 45%, #121110 100%)',
      boxShadow: '0 40px 90px rgba(0,0,0,0.65), inset 0 2px 3px rgba(255,255,255,0.25)',
    }} />
    {/* crown */}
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
  const opacity = interpolate(f, [0, XFADE, len - XFADE, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const zoom = interpolate(f, [0, len], [1, 1.035], { easing: Easing.inOut(Easing.quad) });
  const scale = WATCH / 480;
  return (
    <AbsoluteFill style={{ opacity }}>
      <Img src={staticFile(`screens/${s.screen}.png`)} style={{ width: WATCH, height: WATCH, transform: `scale(${zoom})` }} />
      {s.tap && <TapMark x={s.tap.x * scale} y={s.tap.y * scale} at={LEAD + Math.round(s.tap.at * FPS)} />}
    </AbsoluteFill>
  );
};

const TapMark: React.FC<{ x: number; y: number; at: number }> = ({ x, y, at }) => {
  const f = useCurrentFrame() - at;
  if (f < 0 || f > 24) return null;
  const r = interpolate(f, [0, 24], [18, 70]);
  const o = interpolate(f, [0, 6, 24], [0, 0.85, 0]);
  return <div style={{
    position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%',
    background: `rgba(255,255,255,${o * 0.35})`, border: `3px solid rgba(255,255,255,${o})`,
  }} />;
};

const Caption: React.FC<{ text: string; len: number; index: number }> = ({ text, len, index }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: f - 4, fps, config: { damping: 200 } });
  const leave = interpolate(f, [len - XFADE, len], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{
      position: 'absolute', left: 1060, top: 0, bottom: 0, width: 720, display: 'flex', flexDirection: 'column',
      justifyContent: 'center', opacity: enter * leave, transform: `translateY(${(1 - enter) * 30}px)`,
    }}>
      <div style={{ color: C.accent, fontSize: 30, fontWeight: 600, letterSpacing: 2, marginBottom: 18 }}>
        {String(index + 1).padStart(2, '0')}
      </div>
      <div style={{ color: C.text, fontSize: 68, fontWeight: 650, lineHeight: 1.12 }}>{text}</div>
    </div>
  );
};

const VoiceChip: React.FC = () => {
  // Which voice is reading, so the switch mid-way is seen as well as heard.
  const f = useCurrentFrame();
  const v = SCENES.findIndex((s) => s.lines.includes('b1'));
  const switchAt = starts[v] + LEAD + dur('a6') + 6;
  const natural = f >= switchAt;
  const pop = natural ? spring({ frame: f - switchAt, fps: FPS, config: { damping: 12 } }) : 1;
  if (f >= END_START) return null;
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
        <Sequence key={s.screen} from={starts[i]} durationInFrames={sceneLen(s)} layout="none">
          <Screen s={s} len={sceneLen(s)} />
        </Sequence>
      ))}
    </Watch>
    {SCENES.map((s, i) => (
      <Sequence key={'c' + s.screen} from={starts[i]} durationInFrames={sceneLen(s)}>
        <Caption text={s.caption} len={sceneLen(s)} index={i} />
      </Sequence>
    ))}
    {SCENES.map((s, i) => {
      let t = starts[i] + LEAD;
      return s.lines.map((l) => {
        const from = t;
        t += dur(l) + 6;
        return <Sequence key={l} from={from}><Audio src={staticFile(`voice/${l}.wav`)} /></Sequence>;
      });
    })}
    <VoiceChip />
    <Sequence from={END_START} durationInFrames={END_LEN}>
      <EndCard />
      <Sequence from={LEAD}><Audio src={staticFile(`voice/${END_LINE}.wav`)} /></Sequence>
    </Sequence>
  </AbsoluteFill>
);
