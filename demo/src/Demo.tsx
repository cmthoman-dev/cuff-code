import React from 'react';
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { CUT, FPS, TAGLINE, dur, footageAt, FULL, SCENE_DEFS, layout, level, tapsOf, totalFor, wordFrames } from './layout';
import { LINES } from '../lines';
import type { Diagram as DiagramKind, Scene, Tap } from './layout';

export { FPS, FULL, SCENE_DEFS, layout, totalFor };
export type { Scene };

// Background music: "Loopster" by Kevin MacLeod (incompetech.com, Creative Commons Attribution 4.0), fetched by `node fetch-music.js`
// and levelled to -23 LUFS, then looped to the video's length by `node music.js` (public/music/bed-loopster.wav). Its licence asks
// for the credit the end card prints. Set MUSIC to null for none.
export const MUSIC: string | null = 'loopster';
const MUSIC_LEVEL = 0.42; // under silence
const MUSIC_DUCKED = 0.14; // under a narrated line
const CREDIT = '"Loopster" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 (creativecommons.org/licenses/by/4.0)';

// The Clay theme, the watch's default (app/src/main/java/dev/cuffcode/CuffTheme.kt).
const C = { accent: '#D97757', light: '#F2B49C', surface: '#2A201C', bg: '#140E0B', text: '#F5EDE8', dim: '#B8A79E' };
const FONT = "'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif";

const WATCH = 640; // screen diameter on the canvas

// A plain round screen in a thin dark rim, with a soft shadow.
const Watch: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={{ position: 'absolute', left: 260, top: (1080 - WATCH) / 2, width: WATCH, height: WATCH }}>
    <div style={{
      position: 'absolute', inset: -16, borderRadius: '50%',
      background: 'linear-gradient(145deg, #34312f, #161514 55%, #0c0b0b)',
      boxShadow: '0 30px 80px rgba(0,0,0,0.6), 0 2px 0 rgba(255,255,255,0.07) inset',
    }} />
    <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', overflow: 'hidden', background: '#000', boxShadow: '0 0 0 2px #050505' }}>
      {children}
    </div>
  </div>
);

/** The dictation screen's words as they are said: the picture's own text is covered, and each word comes in as its time arrives
 *  (see words.py), in the screen's place and size (bottom line fixed, growing upward). */
const Listening: React.FC<{ id: string; at: number }> = ({ id, at }) => {
  const f = useCurrentFrame() - at;
  const k = WATCH / 480;
  const ws = LINES[id].text.split(' ');
  const t = wordFrames(id);
  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <div style={{ position: 'absolute', left: 20 * k, top: 205 * k, width: 440 * k, height: 112 * k, background: '#000' }} />
      <div style={{
        position: 'absolute', left: 60 * k, width: 360 * k, bottom: (480 - 310) * k, textAlign: 'center',
        color: '#F2EDEA', fontFamily: "Roboto, 'Segoe UI', sans-serif", fontSize: 30 * k, lineHeight: `${40 * k}px`,
      }}>
        {ws.filter((_, i) => f >= t[i]).join(' ')}
      </div>
    </div>
  );
};

/** The watch dimmed in voice mode (docs/GUIDE.md, Voice mode): the time, the chat's title, a grey status and an outlined Reply, plain
 *  words on black. While it listens it shows the status and the last words. `ats` is where each narration line is, in this scene's frames. */
const DimChat: React.FC<{ kind: 'convo' | 'demo'; ats: Record<string, [number, number]>; len: number }> = ({ kind, ats, len }) => {
  const f = useCurrentFrame();
  const k = WATCH / 480;
  const inside = (id: string) => ats[id] && f >= ats[id][0] && f < ats[id][1];
  let status = 'Your turn';
  let shown: string[] = [];
  let title = kind === 'demo' ? 'Demo video' : 'Trail map offline mode';
  if (kind === 'demo') {
    status = f >= (ats.n1?.[0] ?? 0) + 24 ? 'Claude is working' : 'Your turn';
  } else if (ats.ca1 && ats.u2 && ats.ca2) {
    if (f >= ats.ca1[0] && f < ats.ca1[1]) status = 'Reading';
    else if (f >= ats.ca1[1] && f < ats.u2[1]) {
      status = 'Listening';
      const t = wordFrames('u2'), ws = LINES.u2.text.split(' ');
      shown = ws.filter((_, i) => f - ats.u2[0] >= t[i]);
    } else if (f >= ats.u2[1] && f < ats.ca2[0]) {
      const since = f - ats.u2[1];
      status = since < 20 ? 'Sending' : since < 40 ? 'Waiting for Claude' : 'Claude is working';
      shown = since < 20 ? LINES.u2.text.split(' ') : [];
    } else if (inside('ca2')) status = 'Reading';
  }
  const listening = status === 'Listening' || status === 'Sending';
  // The microphone opens by itself after a reply that asks something: a ripple and a note, no tap.
  const opened = kind === 'convo' && ats.ca1 ? f - ats.ca1[1] : -1;
  const grey = '#8d8a88';
  const base: React.CSSProperties = { position: 'absolute', left: 0, width: 480 * k, textAlign: 'center', color: grey, fontFamily: "Roboto, 'Segoe UI', sans-serif" };
  const fade = interpolate(f, [0, 8], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#000', opacity: fade * interpolate(f, [len - CUT, len], [1, 0], { extrapolateLeft: 'clamp' }) }}>
      <div style={{ ...base, top: 78 * k, fontSize: 30 * k }}>6:41 AM</div>
      {opened >= 0 && opened < 70 && [0, 14, 28].map((d0) => {
        const p = (opened - d0) / 40;
        return p > 0 && p < 1 ? <div key={d0} style={{ position: 'absolute', left: (240 - 40 - 150 * p) * k, top: (180 - 40 - 150 * p) * k, width: (80 + 300 * p) * k, height: (80 + 300 * p) * k, borderRadius: '50%', border: `${3 * k}px solid ${C.accent}`, opacity: 0.7 * (1 - p) }} /> : null;
      })}
      {opened >= 0 && status === 'Listening' && <div style={{ ...base, top: 335 * k, fontSize: 22 * k, color: C.accent, opacity: interpolate(opened, [0, 8, 60, 80], [0, 1, 1, 0], { extrapolateRight: 'clamp' }) }}>Microphone opened by itself</div>}
      {!listening && <div style={{ ...base, top: 178 * k, fontSize: 24 * k, color: '#6f6c6a' }}>{title}</div>}
      <div style={{ ...base, top: (listening ? 170 : 284) * k, fontSize: 25 * k }}>{status}</div>
      {listening && <div style={{ ...base, left: 50 * k, width: 380 * k, top: 225 * k, fontSize: 29 * k, lineHeight: `${40 * k}px`, color: '#b9b5b2' }}>{shown.join(' ')}</div>}
      {!listening && (
        <div style={{
          position: 'absolute', left: 175 * k, top: 372 * k, width: 130 * k, height: 54 * k, borderRadius: 30 * k, border: `${2 * k}px solid #5d5a58`,
          color: '#a9a5a3', fontFamily: "Roboto, 'Segoe UI', sans-serif", fontSize: 28 * k, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
        }}>Reply</div>
      )}
    </div>
  );
};

const Screen: React.FC<{ s: Scene; len: number; listenAt?: number; spots: Placed[] }> = ({ s, len, listenAt, spots }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  let src: string;
  if ('clip' in s) {
    src = staticFile(`frames/${s.clip}/${String(footageAt(s, f)).padStart(4, '0')}.png`);
  } else {
    const still = [...(s as { stills: { screen: string; from: number }[] }).stills].reverse().find((x) => f >= x.from) ?? (s as { stills: { screen: string }[] }).stills[0];
    src = staticFile(`screens/${still.screen}.png`);
  }
  const taps = tapsOf(s);
  const scale = WATCH / 480;
  return (
    <AbsoluteFill style={{ opacity }}>
      <Watch>
        <Img src={src} style={{ width: WATCH, height: WATCH }} />
        {'listen' in s && s.listen && src.includes(s.listen.screen) && listenAt !== undefined && <Listening id={s.listen.id} at={listenAt} />}
        {spots.map((p, i) => <SpotMark key={'s' + i} {...p} />)}
        {taps.map((t, i) => <TapMark key={i} x={t.x * scale} y={t.y * scale} at={t.frame} />)}
      </Watch>
    </AbsoluteFill>
  );
};

/** A highlight on the watch: the row being talked about is outlined in the theme's light colour, and the rest of the screen dims a little. */
const SpotMark: React.FC<Placed> = ({ from, to, x, y, w, h }) => {
  const f = useCurrentFrame();
  if (f < from - 1 || f > to + 8) return null;
  const k = WATCH / 480;
  const o = interpolate(f, [from, from + 8, to, to + 8], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const grow = interpolate(f, [from, from + 10], [10, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{
      position: 'absolute', left: (x - grow) * k, top: (y - grow) * k, width: (w + grow * 2) * k, height: (h + grow * 2) * k, borderRadius: 30 * k, boxSizing: 'border-box',
      border: `${4 * k}px solid ${C.light}`, opacity: o, boxShadow: `0 0 ${18 * k}px ${C.accent}, 0 0 0 ${600 * k}px rgba(0,0,0,${0.45})`,
    }} />
  );
};
type Placed = { from: number; to: number; x: number; y: number; w: number; h: number };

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

/** The rings, one at a time: the chat on the watch (the guide's picture), everything else dimmed, and the ring being named traced in
 *  the theme's colour. Weekly: the outer ring, clockwise from 12 o'clock. Context: the dashed ring inside it. Five-hour: the thin bar
 *  under the model badge, on plans that have one (docs/GUIDE.md). `step` is 0 (all), 1, 2 or 3 (none dimmed at the ends). */
const RingTour: React.FC<{ step: number; len: number }> = ({ step, len }) => {
  const f = useCurrentFrame();
  const k = WATCH / 480;
  const o = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const cx = 240, cy = 240;
  const arc = (r: number, pct: number) => {
    const a = (pct / 100) * 2 * Math.PI - Math.PI / 2;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    return `M ${cx} ${cy - r} A ${r} ${r} 0 ${pct > 50 ? 1 : 0} 1 ${x} ${y}`;
  };
  const dim = step === 1 || step === 2 ? <circle cx={cx} cy={cy} r={218} fill="rgba(0,0,0,0.72)" />
    : step === 3 ? <path fillRule="evenodd" fill="rgba(0,0,0,0.72)" d={`M ${cx - 240} ${cy} a 240 240 0 1 0 480 0 a 240 240 0 1 0 -480 0 M 190 38 h 100 a 8 8 0 0 1 8 8 v 22 a 8 8 0 0 1 -8 8 h -100 a 8 8 0 0 1 -8 -8 v -22 a 8 8 0 0 1 8 -8 z`} /> : null;
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <Watch>
        <Img src={staticFile('screens/chat-bar.png')} style={{ width: WATCH, height: WATCH }} />
        <svg viewBox="0 0 480 480" width={WATCH} height={WATCH} style={{ position: 'absolute', left: 0, top: 0 }}>
          <defs><filter id="glow"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter></defs>
          {dim}
          {step === 1 && <path d={arc(236, 42)} stroke={C.light} strokeWidth={9} fill="none" strokeLinecap="round" filter="url(#glow)" />}
          {step === 2 && <circle cx={cx} cy={cy} r={226} stroke="#fff" strokeWidth={6} strokeDasharray="7 7" fill="none" filter="url(#glow)" />}
          {step === 3 && <rect x={196} y={44} width={88} height={30} rx={8} stroke={C.light} strokeWidth={4} fill="none" filter="url(#glow)" />}
        </svg>
      </Watch>
    </AbsoluteFill>
  );
};

/** The caption of the ring tour: the three names, the one being said lit. */
const TourCaption: React.FC<{ text: string; sub: string[]; step: number; len: number }> = ({ text, sub, step, len }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: f - 4, fps, config: { damping: 200 } });
  const leave = interpolate(f, [len - CUT, len], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 1060, top: 0, bottom: 0, width: 760, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: enter * leave }}>
      <div style={{ color: C.text, fontSize: 68, fontWeight: 650, lineHeight: 1.12 }}>{text}</div>
      {sub.map((t, i) => (
        <div key={i} style={{
          fontSize: 38, marginTop: i ? 16 : 34, color: step === i + 1 ? C.light : C.dim, opacity: step === i + 1 ? 1 : 0.5,
          transform: `translateX(${step === i + 1 ? 14 : 0}px)`, transition: 'none',
        }}>{step === i + 1 ? '\u25B8 ' : ''}{t}</div>
      ))}
    </div>
  );
};

/** A scene's caption: its title, and under it the lines of `sub`, each from its own frame (as its words are said). */
const Caption: React.FC<{ text: string; sub?: { t: string; at: number }[]; len: number }> = ({ text, sub, len }) => {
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
      {sub?.map(({ t, at }, i) => {
        const o = spring({ frame: f - at, fps, config: { damping: 200 } });
        return <div key={i} style={{ color: C.light, fontSize: 36, marginTop: i ? 14 : 34, opacity: o, transform: `translateX(${(1 - o) * 24}px)` }}>{t}</div>;
      })}
    </div>
  );
};

const Box: React.FC<{ x: number; y: number; w: number; h: number; title: string; note?: string; hot?: boolean; at: number; dashed?: boolean; top?: boolean }> = ({ x, y, w, h, title, note, hot, at, dashed, top }) => {
  const f = useCurrentFrame();
  const o = spring({ frame: f - at, fps: FPS, config: { damping: 200 } });
  return (
    <div style={{
      position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 28, opacity: o, transform: `scale(${0.94 + 0.06 * o})`,
      background: C.surface, border: `3px ${dashed ? 'dashed' : 'solid'} ${hot ? C.accent : '#4a3c35'}`, color: C.text,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: top ? 'flex-start' : 'center', paddingTop: top ? 22 : 0, boxSizing: 'border-box', textAlign: 'center', fontFamily: FONT,
    }}>
      <div style={{ fontSize: w < 250 ? 30 : 36, fontWeight: 650, whiteSpace: "nowrap" }}>{title}</div>
      {note && <div style={{ fontSize: 24, color: C.dim, marginTop: 8, padding: '0 14px' }}>{note}</div>}
    </div>
  );
};

const Link: React.FC<{ x: number; y: number; w: number; label: string; at: number }> = ({ x, y, w, label, at }) => {
  const f = useCurrentFrame();
  const o = interpolate(f, [at, at + 14], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, opacity: o, textAlign: 'center', color: C.light, fontSize: 22, fontFamily: FONT }}>
      <div style={{ height: 4, background: C.accent, borderRadius: 2, margin: '0 0 12px', width: `${o * 100}%` }} />
      {label}
    </div>
  );
};

/** The drawn scenes: how the watch reaches your computer, what stays on it, and what the plugin's hooks bring. Each box appears as
 *  the narration names it (q: the scene's frame at which a word of a line is said). */
const Diagram: React.FC<{ kind: DiagramKind; len: number; q: (id: string, word?: string | number, plus?: number) => number }> = ({ kind, len, q }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ opacity }}>
      {kind === 'relay' && (
        <>
          <Box x={60} y={420} w={160} h={150} title="Watch" at={q('d1a')} hot />
          <Link x={225} y={480} w={150} label="Bluetooth" at={q('d1a', 'through')} />
          <Box x={380} y={420} w={160} h={150} title="Phone" note="relay app" at={q('d1a', 'phone', -4)} />
          <Link x={545} y={480} w={230} label="Home Wi-Fi or a private network" at={q('d1b', 'Pass')} />
          <Box x={780} y={400} w={220} h={190} title="Your computer" note="the bridge" at={q('d1b', 'reach')} hot />
        </>
      )}
      {kind === 'privacy' && (
        <>
          <Box x={60} y={290} w={560} h={400} title="Your computer" at={q('d2a')} hot top />
          <Box x={85} y={380} w={150} h={90} title="Bridge" at={q('d2a', 'bridge', -3)} />
          <Box x={255} y={380} w={170} h={90} title="Dictation" at={q('d2a', 'dictation', -3)} />
          <Box x={445} y={380} w={150} h={90} title="Voices" at={q('d2a', 'voices', -3)} />
          <Box x={85} y={510} w={510} h={150} title="Claude Code" note="your own Claude account" at={q('d2b')} />
          <Link x={625} y={590} w={110} label="Claude Code only" at={q('d2b', 'directly')} />
          <Box x={745} y={540} w={255} h={110} title="Anthropic" at={q('d2b', 'Anthropic', -3)} />
          <Box x={700} y={290} w={300} h={110} title="Cuff Code server" note="none" at={q('d2c', 'no')} dashed />
          <Box x={700} y={415} w={300} h={110} title="Telemetry" note="none" at={q('d2c', 'telemetry', -8)} dashed />
        </>
      )}
      {kind === 'plugin' && (
        <>
          <Box x={40} y={300} w={210} h={140} title="Claude Code" note="in your terminal" at={q('p1', 'Claude', -4)} hot />
          <Link x={255} y={355} w={50} label="" at={q('p1', 'plugin', -10)} />
          <Box x={310} y={300} w={200} h={140} title="Plugin hooks" note="cuff-code" at={q('p1', 'plugin', -4)} hot />
          <Link x={515} y={355} w={50} label="" at={q('p1', 'brings')} />
          <Box x={570} y={300} w={200} h={140} title="Bridge" note="on your computer" at={q('p1', 'brings', 6)} />
          <Link x={775} y={355} w={50} label="" at={q('p1', 'watch', -10)} />
          <Box x={830} y={300} w={170} h={140} title="Watch" note="through your phone" at={q('p1', 'watch', -4)} hot />
          <Box x={50} y={520} w={300} h={120} title="Permissions" note="Allow or Deny" at={q('p2', 'permission', -3)} />
          <Box x={370} y={520} w={300} h={120} title="Questions" note="Claude asks, you tap" at={q('p3', "Claude's", -3)} />
          <Box x={690} y={520} w={310} h={120} title="Session start" note="starts the bridge" at={q('p3', 'start', -3)} />
        </>
      )}
    </AbsoluteFill>
  );
};

const VoiceChip: React.FC<{ talk: { at: number; role: string; name: string }[]; before: number }> = ({ talk, before }) => {
  // Whose voice is reading, so a change is seen as well as heard.
  const f = useCurrentFrame();
  if (f >= before) return null;
  const now = [...talk].reverse().find((t) => f >= t.at);
  const name = now?.name ?? talk[0]?.name ?? '';
  const role = now?.role ?? talk[0]?.role ?? '';
  const changed = now && talk.findIndex((t) => t === now) > 0 && talk[talk.indexOf(now) - 1].name !== now.name;
  const pop = changed ? spring({ frame: f - now!.at, fps: FPS, config: { damping: 12 } }) : 1;
  return (
    <div style={{
      position: 'absolute', right: 80, top: 60, padding: '12px 26px', borderRadius: 40, fontSize: 26,
      color: C.text, background: C.surface, border: `2px solid ${changed ? C.accent : '#4a3c35'}`,
      transform: `scale(${0.9 + 0.1 * pop})`, fontFamily: FONT,
    }}>
      <span style={{ color: C.dim }}>{role} · </span>{name}
    </div>
  );
};

const EndCard: React.FC = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = spring({ frame: f, fps, config: { damping: 200 } });
  const b = spring({ frame: f - 18, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily: FONT, background: C.bg, paddingBottom: 150 }}>
      <div style={{ opacity: a, transform: `translateY(${(1 - a) * 30}px)`, color: C.text, fontSize: 120, fontWeight: 700 }}>
        Cuff Code
      </div>
      <div style={{ opacity: b, color: C.light, fontSize: 52, marginTop: 10 }}>{LINES[TAGLINE].text.replace(/^Cuff Code\.\s*/, '')}</div>
      <div style={{ opacity: b, color: C.dim, fontSize: 30, marginTop: 40 }}>github.com/cmthoman-dev/cuff-code</div>
      <div style={{
        position: 'absolute', left: 160, right: 160, bottom: 56, opacity: b * 0.8, color: C.dim, fontSize: 22, lineHeight: 1.45, textAlign: 'center',
      }}>
        <div>Unofficial. Not affiliated with or endorsed by Anthropic.</div>
        <div style={{ marginTop: 10 }}>
          Read-aloud voices: Tontaube (TontaubeV1.1, Tontaube Community Model License 1.0; Flash, Apache-2.0). Powered by TontaubeV1.
          Dictation: Whisper distil-small.en (MIT) with punct_cap_seg_en (Apache-2.0).
        </div>
        {MUSIC && <div style={{ marginTop: 10 }}>Music: {CREDIT}.</div>}
        <div style={{ marginTop: 10 }}>
          We did not create these models. They run on your own computer, not on a server of ours. No telemetry. Bring your own Claude account.
        </div>
      </div>
    </AbsoluteFill>
  );
};

type Lay = ReturnType<typeof layout>;
/** The step (1 weekly, 2 context, 3 five-hour) for the frame of the scene, from where the lines are. */
const TourStep: React.FC<{ L: Lay; i: number; len: number; sub: string[]; text: string }> = ({ L, i, len, sub, text }) => {
  const f = useCurrentFrame();
  const at = (id: string) => L.placed[i].find((p) => p.id === id)!.at;
  const step = f >= at('g8f') ? 3 : f >= at('g8c') ? 2 : f >= at('g8w') ? 1 : 0;
  return <><RingTour step={step} len={len} /><TourCaption text={text} sub={sub} step={step} len={len} /></>;
};

const TWO = (n: number) => String(n).padStart(2, '0');
const timecode = (f: number) => {
  const ms = Math.floor((f / FPS) * 1000);
  return `${TWO(Math.floor(ms / 60000))}:${TWO(Math.floor(ms / 1000) % 60)}.${Math.floor((ms % 1000) / 100)}`;
};

/** The review copy's corner: the time, the line being read and the scene (ids as in the cues table). */
const ReviewTag: React.FC<{ L: ReturnType<typeof layout>; ids: string[] }> = ({ L, ids }) => {
  const f = useCurrentFrame();
  const line = L.spans.find((x) => f >= x.from && f < x.to);
  let si = 0;
  L.starts.forEach((st, i) => { if (f >= st + (i ? CUT / 2 : 0)) si = i; });
  return (
    <div style={{
      position: 'absolute', left: 24, bottom: 20, padding: '6px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.65)', color: '#fff',
      fontFamily: 'Consolas, monospace', fontSize: 26, zIndex: 10,
    }}>
      {timecode(f)} · {line ? line.id : '-'} · {ids[si]}
    </div>
  );
};

/** A composition from a list of scene ids (SCENE_DEFS): the full video is FULL; shorter cuts pick and order scenes.
 *  With review, a small timecode, line id and scene id are burned into a corner. */
export const makeDemo = (ids: string[], review = false): React.FC => {
  const L = layout(ids);
  const endAt = L.scenes.findIndex((s) => 'end' in s);
  const endStart = endAt >= 0 ? L.starts[endAt] : L.total;
  // The music drops under each narrated line and comes back between them, with a slow fade in and out.
  const music = (f: number) => {
    const near = L.spans.reduce((m, x) => Math.max(m, interpolate(f, [x.from - 10, x.from + 2, x.to - 2, x.to + 18], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })), 0);
    // No fade at the end: music.js lands the track's own ending there.
    const fade = interpolate(f, [0, 45, L.total - 6, L.total], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    return fade * (MUSIC_LEVEL + (MUSIC_DUCKED - MUSIC_LEVEL) * near);
  };
  // One caption for scenes that follow each other under the same title: the title stays, and each scene's lines come in under it.
  const captions: { from: number; len: number; text: string; sub: { t: string; at: number }[] }[] = [];
  L.scenes.forEach((s, i) => {
    if ('end' in s || 'tour' in s) return;
    const before = captions[captions.length - 1];
    const joins = i > 0 && before && L.scenes[i - 1].caption === s.caption && before.from + before.len === L.starts[i - 1] + L.lens[i - 1];
    const g = joins ? before : { from: L.starts[i], len: 0, text: s.caption, sub: [] };
    if (!joins) captions.push(g);
    g.len = L.starts[i] + L.lens[i] - g.from;
    s.sub?.forEach((t, j) => g.sub.push({ t, at: L.starts[i] - g.from + (s.subCue?.[j] ? L.when(i, s.subCue[j]!) - 3 : 14 + j * 12) }));
  });
  const spots = (s: Scene, i: number): Placed[] => (s.spots ?? []).map((p) => ({ ...p, from: L.when(i, p.on), to: p.off ? L.when(i, p.off) : L.lens[i] - CUT }));
  const Comp: React.FC = () => (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 50%, #2e211b 0%, ${C.bg} 65%)`, fontFamily: FONT }}>
      {L.scenes.map((s, i) => ('clip' in s || 'stills' in s) && (
        <Sequence key={i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Screen s={s} len={L.lens[i]} spots={spots(s, i)} listenAt={'listen' in s && s.listen ? L.placed[i].find((p) => p.id === s.listen!.id)?.at : undefined} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => 'dim' in s && (
        <Sequence key={'m' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Watch><DimChat kind={s.dim} len={L.lens[i]} ats={Object.fromEntries(L.placed[i].map((p) => [p.id, [p.at, p.at + dur(p.id)]]))} /></Watch>
        </Sequence>
      ))}
      {L.scenes.map((s, i) => 'diagram' in s && (
        <Sequence key={'d' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Diagram kind={s.diagram} len={L.lens[i]} q={(id, word, plus) => L.when(i, [id, word, plus])} />
        </Sequence>
      ))}
      {captions.map((g, i) => (
        <Sequence key={'c' + i} from={g.from} durationInFrames={g.len}>
          <Caption text={g.text} sub={g.sub} len={g.len} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => 'tour' in s && (
        <Sequence key={'tc' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <TourStep L={L} i={i} len={L.lens[i]} sub={s.sub!} text={s.caption} />
        </Sequence>
      ))}
      {MUSIC && <Audio src={staticFile(`music/bed-${MUSIC}.wav`)} volume={music} />}
      {L.scenes.flatMap((s, i) => L.placed[i].map((l) => (
        <Sequence key={l.id} from={L.starts[i] + l.at}><Audio src={staticFile(`voice/${l.id}.wav`)} volume={level(l.id)} /></Sequence>
      )))}
      <VoiceChip talk={L.talk} before={endStart} />
      {endAt >= 0 && (
        <Sequence from={endStart} durationInFrames={L.lens[endAt]}><EndCard /></Sequence>
      )}
      {review && <ReviewTag L={L} ids={ids} />}
    </AbsoluteFill>
  );
  return Comp;
};

export const Demo = makeDemo(FULL);
export const DemoReview = makeDemo(FULL, true);
export const totalFrames = totalFor(FULL);
