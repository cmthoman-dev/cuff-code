import React from 'react';
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { CUT, FPS, FULL, SCENE_DEFS, holdOf, layout, tapsOf, totalFor } from './layout';
import type { Diagram as DiagramKind, Scene, Tap } from './layout';

export { FPS, FULL, SCENE_DEFS, layout, totalFor };
export type { Scene };

// Background music: one of the beds music.py makes ('bed', 'alt', 'up1' ... 'up3'), or a downloaded track ('track-loopster', 'track-eternity',
// 'track-groundwork', 'track-funky-chunk'; `node fetch-music.js` gets them, README.md has their licence), or null for none.
export const MUSIC: string | null = 'bed';
const TRACK = MUSIC?.startsWith('track-') ?? false; // downloaded tracks are levelled to -23 LUFS, so they sit higher than the synthesised beds
const MUSIC_LEVEL = TRACK ? 0.5 : 0.1; // under silence
const MUSIC_DUCKED = TRACK ? 0.18 : 0.035; // under a narrated line
// The licence asks for this credit when one of the tracks is used (Creative Commons Attribution 4.0).
const TITLES: Record<string, string> = { 'track-loopster': 'Loopster', 'track-eternity': 'Eternity', 'track-groundwork': 'Groundwork', 'track-funky-chunk': 'Funky Chunk' };
const CREDIT = MUSIC && TITLES[MUSIC] ? `Music: "${TITLES[MUSIC]}" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 (creativecommons.org/licenses/by/4.0).` : '';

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

const Screen: React.FC<{ s: Scene; len: number }> = ({ s, len }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  let src: string;
  if ('clip' in s) {
    // Past the end of its footage, a scene holds the last frame.
    const n = Math.min(Math.max(f - (s.hold ?? 0), 0), Math.min(s.footage.frames, s.trim ?? 1e9) - 1);
    src = staticFile(`frames/${s.clip}/${String(n).padStart(4, '0')}.png`);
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
        {taps.map((t, i) => <TapMark key={i} x={t.x * scale} y={t.y * scale} at={t.frame} />)}
      </Watch>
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

const Caption: React.FC<{ text: string; sub?: string[]; len: number }> = ({ text, sub, len }) => {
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
      {sub?.map((t, i) => {
        const o = spring({ frame: f - 14 - i * 12, fps, config: { damping: 200 } });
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

/** The drawn scenes: how the watch reaches your computer, what stays on it, and what the plugin's hooks bring. Each step appears as
 *  its line of narration starts (cues: where each line starts, in the scene's own frames). */
const Diagram: React.FC<{ kind: DiagramKind; len: number; cues: number[] }> = ({ kind, len, cues }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const c = (n: number) => (cues[Math.min(n, cues.length - 1)] ?? 0) + 2;
  return (
    <AbsoluteFill style={{ opacity }}>
      {kind === 'relay' && (
        <>
          <Box x={60} y={420} w={160} h={150} title="Watch" at={c(0)} hot />
          <Link x={225} y={480} w={150} label="Bluetooth" at={c(0) + 22} />
          <Box x={380} y={420} w={160} h={150} title="Phone" note="relay app" at={c(0) + 14} />
          <Link x={545} y={480} w={230} label="Home Wi-Fi or a private network" at={c(1) + 14} />
          <Box x={780} y={400} w={220} h={190} title="Your computer" note="the bridge" at={c(1)} hot />
        </>
      )}
      {kind === 'privacy' && (
        <>
          <Box x={60} y={290} w={560} h={400} title="Your computer" at={c(0)} hot top />
          <Box x={85} y={380} w={150} h={90} title="Bridge" at={c(0) + 14} />
          <Box x={255} y={380} w={170} h={90} title="Dictation" at={c(0) + 22} />
          <Box x={445} y={380} w={150} h={90} title="Voices" at={c(0) + 30} />
          <Box x={85} y={510} w={510} h={150} title="Claude Code" note="your own Claude account" at={c(1)} />
          <Link x={625} y={590} w={110} label="Claude Code only" at={c(1) + 16} />
          <Box x={745} y={540} w={255} h={110} title="Anthropic" at={c(1) + 22} />
          <Box x={700} y={290} w={300} h={110} title="Cuff Code server" note="none" at={c(2)} dashed />
          <Box x={700} y={415} w={300} h={110} title="Telemetry" note="none" at={c(2) + 12} dashed />
        </>
      )}
      {kind === 'plugin' && (
        <>
          <Box x={40} y={300} w={210} h={140} title="Claude Code" note="in your terminal" at={c(0)} hot />
          <Link x={255} y={355} w={50} label="" at={c(0) + 14} />
          <Box x={310} y={300} w={200} h={140} title="Plugin hooks" note="cuff-code" at={c(0) + 12} hot />
          <Link x={515} y={355} w={50} label="" at={c(0) + 26} />
          <Box x={570} y={300} w={200} h={140} title="Bridge" note="on your computer" at={c(0) + 24} />
          <Link x={775} y={355} w={50} label="" at={c(0) + 38} />
          <Box x={830} y={300} w={170} h={140} title="Watch" note="through your phone" at={c(0) + 36} hot />
          <Box x={50} y={520} w={300} h={120} title="Permissions" note="Allow or Deny" at={c(1)} />
          <Box x={370} y={520} w={300} h={120} title="Questions" note="Claude asks, you tap" at={c(2)} />
          <Box x={690} y={520} w={310} h={120} title="Session start" note="starts the bridge" at={c(2) + 20} />
        </>
      )}
    </AbsoluteFill>
  );
};

const VoiceChip: React.FC<{ talk: { at: number; name: string }[]; before: number }> = ({ talk, before }) => {
  // Whose voice is reading, so a change is seen as well as heard.
  const f = useCurrentFrame();
  if (f >= before) return null;
  const now = [...talk].reverse().find((t) => f >= t.at);
  const name = now?.name ?? talk[0]?.name ?? '';
  const changed = now && talk.findIndex((t) => t === now) > 0 && talk[talk.indexOf(now) - 1].name !== now.name;
  const pop = changed ? spring({ frame: f - now!.at, fps: FPS, config: { damping: 12 } }) : 1;
  return (
    <div style={{
      position: 'absolute', right: 80, top: 60, padding: '12px 26px', borderRadius: 40, fontSize: 26,
      color: C.text, background: C.surface, border: `2px solid ${changed ? C.accent : '#4a3c35'}`,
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
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily: FONT, background: C.bg, paddingBottom: 150 }}>
      <div style={{ opacity: a, transform: `translateY(${(1 - a) * 30}px)`, color: C.text, fontSize: 120, fontWeight: 700 }}>
        Cuff Code
      </div>
      <div style={{ opacity: b, color: C.light, fontSize: 52, marginTop: 10 }}>Build conversationally, on the go.</div>
      <div style={{ opacity: b, color: C.dim, fontSize: 30, marginTop: 40 }}>github.com/cmthoman-dev/cuff-code</div>
      <div style={{
        position: 'absolute', left: 160, right: 160, bottom: 56, opacity: b * 0.8, color: C.dim, fontSize: 22, lineHeight: 1.45, textAlign: 'center',
      }}>
        <div>Unofficial. Not affiliated with or endorsed by Anthropic.</div>
        <div style={{ marginTop: 10 }}>
          Read-aloud voices: Tontaube (TontaubeV1.1, Tontaube Community Model License 1.0; Flash, Apache-2.0). Powered by TontaubeV1.
          Dictation: Whisper distil-small.en (MIT) with punct_cap_seg_en (Apache-2.0).
        </div>
        {CREDIT && <div style={{ marginTop: 10 }}>{CREDIT}</div>}
        <div style={{ marginTop: 10 }}>
          We did not create these models. They run on your own computer, not on a server of ours. No telemetry. Bring your own Claude account.
        </div>
      </div>
    </AbsoluteFill>
  );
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
    const near = L.spans.reduce((m, x) => Math.max(m, interpolate(f, [x.from - 8, x.from + 4, x.to - 2, x.to + 14], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })), 0);
    const fade = interpolate(f, [0, 45, L.total - 60, L.total], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    return fade * (MUSIC_LEVEL + (MUSIC_DUCKED - MUSIC_LEVEL) * near);
  };
  const Comp: React.FC = () => (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 50%, #2e211b 0%, ${C.bg} 65%)`, fontFamily: FONT }}>
      {L.scenes.map((s, i) => ('clip' in s || 'stills' in s) && (
        <Sequence key={i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Screen s={s} len={L.lens[i]} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => 'diagram' in s && (
        <Sequence key={'d' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Diagram kind={s.diagram} len={L.lens[i]} cues={L.placed[i].map((p) => p.at)} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => !('end' in s) && (
        <Sequence key={'c' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Caption text={s.caption} sub={s.sub} len={L.lens[i]} />
        </Sequence>
      ))}
      {MUSIC && <Audio src={staticFile(`music/${MUSIC}.wav`)} volume={music} />}
      {L.scenes.flatMap((s, i) => L.placed[i].map((l) => (
        <Sequence key={l.id} from={L.starts[i] + l.at}><Audio src={staticFile(`voice/${l.id}.wav`)} /></Sequence>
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
