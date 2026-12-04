// Where everything lands: the scenes, their narration, and the timing. No React or Remotion in here, so cues.js can read it too.
import durations from './durations.json';
import browse from '../public/frames/browse.json';
import newchat from '../public/frames/newchat.json';
import working from '../public/frames/working.json';
import tasks from '../public/frames/tasks.json';
import plan from '../public/frames/plan.json';
import model from '../public/frames/model.json';
import settings from '../public/frames/settings.json';
import workers from '../public/frames/workers.json';
import jobs from '../public/frames/jobs.json';
import updates from '../public/frames/updates.json';
import answer from '../public/frames/answer.json';
import voice from '../public/frames/voice.json';
import themes from '../public/frames/themes.json';

export const FPS = 30;
export const CUT = 6; // frames two scenes overlap, fading one into the next
export const GAP = 4; // frames between one narration line and the next

export type Tap = { frame: number; x: number; y: number }; // x, y in the 480 px screen
export type Footage = { frames: number; taps: Tap[] };
// A narration line: at a frame of its scene; or from a footage tap (starting `lead` frames before it); or ending as a tap lands.
// It waits for the line before it to finish.
export type Line = { id: string; at?: number; tap?: number; lead?: number; endTap?: number };
export type Diagram = 'relay' | 'privacy' | 'plugin';

// A scene is self-contained: its picture (footage of the real watch app; stills of the guide's pictures; a drawn diagram; or the end
// card), a caption and its narration. `hold` frames of the first picture come before footage starts; `trim` cuts footage short.
export type Scene = { caption: string; sub?: string[]; lines: Line[]; shows: string } & (
  | { clip: string; footage: Footage; hold?: number; trim?: number }
  | { stills: { screen: string; from: number }[]; taps: Tap[]; frames: number }
  | { diagram: Diagram; frames: number }
  | { end: true }
);

// Who reads each line: the voice chip follows it (u1 is you, dictating, so the chip stays as it was).
const SPEAKER: Record<string, string> = { t1: 'Nora', t3: 'Daniel' };
export const speaker = (id: string) => (id === 'u1' ? '' : SPEAKER[id] ?? (id[0] === 'g' ? 'Keith' : 'Daniel'));

export const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);

export const INTRO = 36; // a beat of picture and title before the first word

// Dictation, cut to the words: it starts, you speak (u1, a voice that isn't the narrator's), the review comes up, send.
const D_SAY = 2 + dur('g3') + GAP;
const D_REVIEW = D_SAY + dur('u1') + 4;
const D_SEND = D_REVIEW + 24;

export const SCENE_DEFS: Record<string, Scene> = {
  browse: {
    clip: 'browse', footage: browse, hold: INTRO, caption: 'Claude Code, on your wrist', lines: [{ id: 'g1', at: INTRO + 2 }],
    shows: 'The watch app: Home scrolls to a project and opens a chat',
  },
  newchat: {
    clip: 'newchat', footage: newchat, caption: 'Start a chat, or a session in any folder', lines: [{ id: 'g2a', at: 4 }, { id: 'g2b', at: 36 }],
    shows: 'New chat, then Claude Code, then a folder and its threads',
  },
  dictation: {
    stills: [{ screen: 'dictation-starting', from: 0 }, { screen: 'dictation-countdown', from: 5 }, { screen: 'dictation-review', from: D_REVIEW }],
    taps: [{ frame: D_SEND, x: 240, y: 254 }], frames: D_SEND + 8,
    caption: 'Talk the change through', lines: [{ id: 'g3', at: 2 }, { id: 'u1', at: D_SAY }, { id: 'g4', at: D_REVIEW + 2 }],
    shows: 'Dictation: starting, listening, the review screen, then Send',
  },
  working: { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'g5', at: 0 }], shows: 'A chat marked as working' },
  tasks: { clip: 'tasks', footage: tasks, caption: 'Follow along on the tasks page', lines: [{ id: 'g6', at: 0 }], shows: 'Swipe to the tasks page and scroll its list' },
  plan: { clip: 'plan', footage: plan, caption: 'Plans and files, as cards', lines: [{ id: 'g7', at: 0 }], shows: 'A plan card in a chat, scrolled up' },
  usage: {
    clip: 'model', footage: model, hold: 40, caption: 'Your usage, at a glance', sub: ['Weekly ring', 'Context ring', 'Five-hour limit'],
    lines: [{ id: 'g8', at: 40 }, { id: 'g8b' }, { id: 'g9', tap: 0 }, { id: 'g9b' }],
    shows: 'Chat scrolls up under the rings; tap the badge; model and effort lists; an effort is picked',
  },
  rings: { clip: 'settings', footage: settings, caption: 'Rings and tile, your way', lines: [{ id: 'g10', at: 0 }], shows: 'Display settings: which rings and tile to show' },
  workers: {
    clip: 'workers', footage: workers, caption: 'Background helpers', sub: ['Side jobs Claude hands off', 'Limits you set', 'Read what each one did'],
    lines: [{ id: 'gw1', at: 8 }, { id: 'gw3' }, { id: 'gw2', tap: 0, lead: 8 }],
    shows: 'Model menu scrolls to Background workers (Helpers, At once, Strongest model, Highest effort); Helpers is tapped and listed',
  },
  jobs: {
    clip: 'jobs', footage: jobs, trim: 150, caption: 'Running in the background', sub: ['Helper agents and commands', 'The model each helper used'],
    lines: [{ id: 'gj1', at: 40 }], shows: 'Tasks page scrolls to Background jobs: a helper agent and a command, running',
  },
  updates: { clip: 'updates', footage: updates, caption: 'See what needs you', lines: [{ id: 'g11', at: 0 }], shows: 'Swipe to Updates; tap the chat that is waiting' },
  answer: {
    clip: 'answer', footage: answer, caption: 'Answer with a tap', lines: [{ id: 'gq', at: 2 }, { id: 'g12', tap: 0, lead: 27 }],
    shows: 'Claude asks two questions; options are tapped, then Send answer',
  },
  voice: {
    clip: 'voice', footage: voice, caption: 'Hear replies in any voice',
    lines: [{ id: 'g13', endTap: 0 }, { id: 't1', tap: 0, lead: -2 }, { id: 't3', tap: 2, lead: -2 }],
    shows: 'Voices screen: tap Conversational (Nora), tap Agentic, pick Daniel',
  },
  plugin: {
    diagram: 'plugin', frames: 60, caption: 'Your terminal sessions, too', sub: ['Permission prompts: allow or deny', "Claude's questions", 'Session start'],
    lines: [{ id: 'p1', at: 4 }, { id: 'p2' }, { id: 'p3' }],
    shows: 'Diagram: Claude Code in a terminal, the plugin hooks, the bridge, the watch; permission prompts, questions, session start',
  },
  relay: {
    diagram: 'relay', frames: 60, caption: 'On the go', sub: ['Watch to phone', 'Phone to your computer', 'Home Wi-Fi or a private network'],
    lines: [{ id: 'd1a', at: 4 }, { id: 'd1b' }], shows: 'Diagram: watch, phone, your computer',
  },
  privacy: {
    diagram: 'privacy', frames: 60, caption: 'Private, on your own computer',
    sub: ['Bridge, dictation and voices run locally', 'No Cuff Code server, no telemetry', 'Your own Claude account (or several)'],
    lines: [{ id: 'd2a', at: 4 }, { id: 'd2b' }, { id: 'd2c' }], shows: 'Diagram: what runs on your computer; Anthropic; no Cuff Code server, no telemetry',
  },
  themes: { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'd3', at: 0 }], shows: 'Theme picker: Indigo, then Mint' },
  end: { end: true, caption: '', lines: [{ id: 'd4', at: 2 }], shows: 'End card: name, tagline, repository, small print' },
};

export const FULL = ['browse', 'newchat', 'dictation', 'working', 'tasks', 'plan', 'usage', 'rings', 'workers', 'jobs', 'updates', 'answer', 'voice', 'plugin', 'relay', 'privacy', 'themes', 'end'];

export const holdOf = (s: Scene) => ('clip' in s ? s.hold ?? 0 : 0);
export const framesOf = (s: Scene) => ('clip' in s ? Math.min(s.footage.frames, s.trim ?? 1e9) + holdOf(s) : 'end' in s ? 0 : s.frames);
export const tapsOf = (s: Scene): Tap[] => ('clip' in s ? s.footage.taps.map((t) => ({ ...t, frame: t.frame + holdOf(s) })) : 'taps' in s ? s.taps : []);

/** Where everything lands for a list of scene ids. Each scene lasts as long as its footage, or until most of its last line is said
 *  (a line may run on into the next scene: the next feature starts while it lands); lines never overlap, so a line waits for the one before it. */
export const layout = (ids: string[]) => {
  const scenes = ids.map((id) => SCENE_DEFS[id]);
  const starts: number[] = [];
  const placed: { id: string; at: number }[][] = [];
  const lens: number[] = [];
  const talk: { at: number; name: string }[] = [];
  const spans: { id: string; scene: string; from: number; to: number }[] = [];
  let at = 0;
  let spoken = -GAP;
  scenes.forEach((s, i) => {
    starts.push(at);
    const taps = tapsOf(s);
    const here: { id: string; at: number }[] = [];
    for (const l of s.lines) {
      let want = 0;
      if (l.at !== undefined) want = l.at;
      else if (l.tap !== undefined) want = taps[l.tap].frame - (l.lead ?? 0);
      else if (l.endTap !== undefined) want = taps[l.endTap].frame - dur(l.id) + 2;
      const when = Math.max(want, spoken + GAP - at, 0);
      here.push({ id: l.id, at: when });
      if (speaker(l.id)) talk.push({ at: at + when, name: speaker(l.id) });
      spans.push({ id: l.id, scene: ids[i], from: at + when, to: at + when + dur(l.id) });
      spoken = at + when + dur(l.id);
    }
    placed.push(here);
    const last = here[here.length - 1];
    const len = 'end' in s ? last.at + dur(last.id) + 22
      : Math.max(framesOf(s), last.at + Math.round(dur(last.id) * 0.6) + 6, 'diagram' in s ? last.at + dur(last.id) + 10 : 0);
    lens.push(len);
    at += len - CUT;
  });
  const total = Math.max(at + CUT, spoken + 20);
  return { scenes, starts, placed, lens, talk, total, spans };
};

export const totalFor = (ids: string[]) => layout(ids).total;
