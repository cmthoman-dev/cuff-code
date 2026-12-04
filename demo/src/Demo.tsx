import React from 'react';
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import durations from './durations.json';
import browse from '../public/frames/browse.json';
import newchat from '../public/frames/newchat.json';
import working from '../public/frames/working.json';
import tasks from '../public/frames/tasks.json';
import plan from '../public/frames/plan.json';
import model from '../public/frames/model.json';
import settings from '../public/frames/settings.json';
import updates from '../public/frames/updates.json';
import answer from '../public/frames/answer.json';
import voice from '../public/frames/voice.json';
import themes from '../public/frames/themes.json';

// The Clay theme, the watch's default (app/src/main/java/dev/cuffcode/CuffTheme.kt).
const C = { accent: '#D97757', light: '#F2B49C', surface: '#2A201C', bg: '#140E0B', text: '#F5EDE8', dim: '#B8A79E' };
const FONT = "'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif";

export const FPS = 30;
const CUT = 6; // frames two scenes overlap, fading one into the next
const GAP = 3; // frames between one narration line and the next

type Tap = { frame: number; x: number; y: number }; // x, y in the 480 px screen
type Footage = { frames: number; taps: Tap[] };
// A narration line: at a frame of its scene, or just after one of the footage's taps. It waits for the line before it to finish.
type Line = { id: string; at?: number; tap?: number };

// A scene is self-contained: its picture (footage of the real watch app, recorded frame by frame by demo/android/DemoFrames.kt;
// stills of the guide's pictures; a drawn diagram; or the end card), a caption and its narration. Compositions pick scenes by id.
export type Scene = { caption: string; sub?: string[]; lines: Line[] } & (
  | { clip: string; footage: Footage }
  | { stills: { screen: string; from: number }[]; taps: Tap[]; frames: number }
  | { diagram: 'relay' | 'privacy'; frames: number }
  | { end: true }
);

// Who reads each line: the voice chip follows it (u1 is you, dictating, so the chip stays as it was).
const SPEAKER: Record<string, string> = { t1: 'Nora', t3: 'Daniel' };
const speaker = (id: string) => (id === 'u1' ? '' : SPEAKER[id] ?? (id[0] === 'g' ? 'Keith' : 'Daniel'));

export const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);

// Dictation, cut to the words: it starts, you speak (u1, a voice that isn't the narrator's), the review comes up, send.
const D_SAY = 2 + dur('g3') + GAP;
const D_REVIEW = D_SAY + dur('u1') + 4;
const D_SEND = D_REVIEW + 24;

export const SCENE_DEFS: Record<string, Scene> = {
  browse: { clip: 'browse', footage: browse, caption: 'Claude Code, on your wrist', lines: [{ id: 'g1', at: 3 }] },
  newchat: { clip: 'newchat', footage: newchat, caption: 'Start a chat, or a session in any folder', lines: [{ id: 'g2', at: 0 }] },
  dictation: {
    stills: [{ screen: 'dictation-starting', from: 0 }, { screen: 'dictation-countdown', from: 5 }, { screen: 'dictation-review', from: D_REVIEW }],
    taps: [{ frame: D_SEND, x: 240, y: 254 }], frames: D_SEND + 8,
    caption: 'Talk the change through', lines: [{ id: 'g3', at: 2 }, { id: 'u1', at: D_SAY }, { id: 'g4', at: D_REVIEW + 2 }],
  },
  working: { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'g5', at: 0 }] },
  tasks: { clip: 'tasks', footage: tasks, caption: 'Follow along on the tasks page', lines: [{ id: 'g6', at: 0 }] },
  plan: { clip: 'plan', footage: plan, caption: 'Plans and files, as cards', lines: [{ id: 'g7', at: 0 }] },
  usage: {
    clip: 'model', footage: model, caption: 'Your usage, at a glance', sub: ['Weekly ring', 'Context ring', 'Five-hour window'],
    lines: [{ id: 'g8', at: 0 }, { id: 'g9', tap: 0 }],
  },
  rings: { clip: 'settings', footage: settings, caption: 'Rings and tile, your way', lines: [{ id: 'g10', at: 0 }] },
  updates: { clip: 'updates', footage: updates, caption: 'See what needs you', lines: [{ id: 'g11', at: 0 }] },
  answer: { clip: 'answer', footage: answer, caption: 'Answer with a tap', lines: [{ id: 'g12', at: 0 }] },
  voice: {
    clip: 'voice', footage: voice, caption: 'Hear replies in any voice',
    lines: [{ id: 'g13', at: 0 }, { id: 't1', tap: 0 }, { id: 't3', tap: 2 }],
  },
  relay: {
    diagram: 'relay', frames: 150, caption: 'On the go', sub: ['Watch to phone', 'Phone to your computer', 'Home Wi-Fi or a private network'],
    lines: [{ id: 'd1', at: 4 }],
  },
  privacy: {
    diagram: 'privacy', frames: 150, caption: 'Private, on your own computer',
    sub: ['Bridge, dictation and voices run locally', 'No Cuff Code server, no telemetry', 'Your own Claude account (or several)'],
    lines: [{ id: 'd2', at: 4 }],
  },
  themes: { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'd3', at: 0 }] },
  end: { end: true, caption: '', lines: [{ id: 'd4', at: 2 }] },
};

export const FULL = ['browse', 'newchat', 'dictation', 'working', 'tasks', 'plan', 'usage', 'rings', 'updates', 'answer', 'voice', 'relay', 'privacy', 'themes', 'end'];

const own = (s: Scene) => ('clip' in s ? s.footage.frames : 'end' in s ? 0 : s.frames);

/** Where everything lands for a list of scene ids. Each scene lasts as long as its footage, or until most of its last line is said
 *  (a line may run on into the next scene: the next feature starts while it lands); lines never overlap, so a line waits for the one before it. */
export const layout = (ids: string[]) => {
  const scenes = ids.map((id) => SCENE_DEFS[id]);
  const starts: number[] = [];
  const placed: { id: string; at: number }[][] = [];
  const lens: number[] = [];
  const talk: { at: number; name: string }[] = [];
  let at = 0;
  let spoken = -GAP;
  for (const s of scenes) {
    starts.push(at);
    const taps = 'clip' in s ? s.footage.taps : 'taps' in s ? s.taps : [];
    const here: { id: string; at: number }[] = [];
    for (const l of s.lines) {
      const want = l.tap !== undefined ? taps[l.tap].frame + 4 : l.at!;
      const when = Math.max(want, spoken + GAP - at);
      here.push({ id: l.id, at: when });
      if (speaker(l.id)) talk.push({ at: at + when, name: speaker(l.id) });
      spoken = at + when + dur(l.id);
    }
    placed.push(here);
    const last = here[here.length - 1];
    const len = 'end' in s ? last.at + dur(last.id) + 22 : Math.max(own(s), last.at + Math.round(dur(last.id) * 0.6) + 6);
    lens.push(len);
    at += len - CUT;
  }
  const total = Math.max(at + CUT, spoken + 20);
  return { scenes, starts, placed, lens, talk, total };
};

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
    const n = Math.min(Math.max(f, 0), s.footage.frames - 1);
    src = staticFile(`frames/${s.clip}/${String(n).padStart(4, '0')}.png`);
  } else {
    const still = [...(s as { stills: { screen: string; from: number }[] }).stills].reverse().find((x) => f >= x.from) ?? (s as { stills: { screen: string }[] }).stills[0];
    src = staticFile(`screens/${still.screen}.png`);
  }
  const taps = 'clip' in s ? s.footage.taps : (s as { taps: Tap[] }).taps;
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
      <div style={{ fontSize: 36, fontWeight: 650 }}>{title}</div>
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

/** The two drawn scenes: how the watch reaches your computer, and what stays on it. */
const Diagram: React.FC<{ kind: 'relay' | 'privacy'; len: number }> = ({ kind, len }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, CUT, len - CUT, len], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ opacity }}>
      {kind === 'relay' ? (
        <>
          <Box x={60} y={420} w={160} h={150} title="Watch" at={4} hot />
          <Link x={225} y={480} w={150} label="Bluetooth" at={30} />
          <Box x={380} y={420} w={160} h={150} title="Phone" note="relay app" at={22} />
          <Link x={545} y={480} w={230} label="Home Wi-Fi or a private network" at={52} />
          <Box x={780} y={400} w={220} h={190} title="Your computer" note="the bridge" at={44} hot />
        </>
      ) : (
        <>
          <Box x={60} y={290} w={560} h={400} title="Your computer" at={4} hot top />
          <Box x={85} y={380} w={150} h={90} title="Bridge" at={18} />
          <Box x={255} y={380} w={170} h={90} title="Dictation" at={26} />
          <Box x={445} y={380} w={150} h={90} title="Voices" at={34} />
          <Box x={85} y={510} w={510} h={150} title="Claude Code" note="your own Claude account" at={44} />
          <Link x={625} y={590} w={110} label="Claude Code only" at={60} />
          <Box x={745} y={540} w={255} h={110} title="Anthropic" at={66} />
          <Box x={700} y={290} w={300} h={110} title="Cuff Code server" note="none" at={74} dashed />
          <Box x={700} y={415} w={300} h={110} title="Telemetry" note="none" at={84} dashed />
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
        <div style={{ marginTop: 10 }}>
          We did not create these models. They run on your own computer, not on a server of ours. No telemetry. Bring your own Claude account.
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** A composition from a list of scene ids (SCENE_DEFS): the full video is FULL; shorter cuts pick and order scenes. */
export const makeDemo = (ids: string[]): React.FC => {
  const L = layout(ids);
  const endAt = L.scenes.findIndex((s) => 'end' in s);
  const endStart = endAt >= 0 ? L.starts[endAt] : L.total;
  const Comp: React.FC = () => (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 50%, #2e211b 0%, ${C.bg} 65%)`, fontFamily: FONT }}>
      {L.scenes.map((s, i) => ('clip' in s || 'stills' in s) && (
        <Sequence key={i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Screen s={s} len={L.lens[i]} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => 'diagram' in s && (
        <Sequence key={'d' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Diagram kind={s.diagram} len={L.lens[i]} />
        </Sequence>
      ))}
      {L.scenes.map((s, i) => !('end' in s) && (
        <Sequence key={'c' + i} from={L.starts[i]} durationInFrames={L.lens[i]}>
          <Caption text={s.caption} sub={s.sub} len={L.lens[i]} />
        </Sequence>
      ))}
      {L.scenes.flatMap((s, i) => L.placed[i].map((l) => (
        <Sequence key={l.id} from={L.starts[i] + l.at}><Audio src={staticFile(`voice/${l.id}.wav`)} /></Sequence>
      )))}
      <VoiceChip talk={L.talk} before={endStart} />
      {endAt >= 0 && (
        <Sequence from={endStart} durationInFrames={L.lens[endAt]}><EndCard /></Sequence>
      )}
    </AbsoluteFill>
  );
  return Comp;
};

export const totalFor = (ids: string[]) => layout(ids).total;
export const Demo = makeDemo(FULL);
export const totalFrames = totalFor(FULL);
