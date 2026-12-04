// Where everything lands: the scenes, their narration, and the timing. No React or Remotion in here, so cues.js can read it too.
import durations from './durations.json';
import words from './words.json';
import browse from '../public/frames/browse.json';
import newchat from '../public/frames/newchat.json';
import working from '../public/frames/working.json';
import plan from '../public/frames/plan.json';
import model from '../public/frames/model.json';
import settings from '../public/frames/settings.json';
import workers from '../public/frames/workers.json';
import jobs2 from '../public/frames/jobs2.json';
import updates from '../public/frames/updates.json';
import answer from '../public/frames/answer.json';
import voice from '../public/frames/voice.json';
import match from '../public/frames/match.json';
import themes from '../public/frames/themes.json';

export const FPS = 30;
export const CUT = 6; // frames two scenes overlap, fading one into the next
export const GAP = 4; // frames between one narration line and the next

export type Tap = { frame: number; x: number; y: number }; // x, y in the 480 px screen
export type Footage = { frames: number; taps: Tap[] };
// A narration line: at a frame of its scene; or from a footage tap (starting `lead` frames before it); or ending as a tap lands.
// It waits for the line before it to finish.
export type Line = { id: string; at?: number; tap?: number; lead?: number; endTap?: number; after?: number };
export type Diagram = 'relay' | 'privacy' | 'plugin';

// A scene is self-contained: its picture (footage of the real watch app; stills of the guide's pictures; a drawn diagram; or the end
// card), a caption and its narration. `hold` frames of the first picture come before footage starts; `trim` cuts footage short.
export type Scene = { caption: string; sub?: string[]; lines: Line[]; shows: string; whole?: boolean } & (
  | { clip: string; footage: Footage; hold?: number; trim?: number; from?: number; speed?: number }
  | { tour: 'rings'; frames: number }
  | { stills: { screen: string; from: number }[]; taps: Tap[]; frames: number; listen?: { id: string; screen: string } }
  | { dim: 'convo' | 'demo'; frames: number }
  | { diagram: Diagram; frames: number }
  | { end: true }
);

// Who reads each line: the voice chip follows it (u1 is you, dictating, so the chip stays as it was).
const SPEAKER: Record<string, string> = { t1: 'Daniel', t3: 'Nora', ca1: 'William', ca2: 'William', u1: 'Hannah', u2: 'Hannah' };
export const speaker = (id: string) => SPEAKER[id] ?? (id[0] === 'g' ? 'Keith' : 'Nora');
/** What the on-screen label says of who is speaking: you (Hannah), Claude (its read-aloud voice), the voice tour, or the narrator. */
export const role = (id: string) => (id[0] === 'u' ? 'You' : id.startsWith('ca') ? 'Claude' : id[0] === 't' ? 'Voice' : 'Narrator');
/** When each word of a dictated line starts, in frames from the line's start. */
export const wordFrames = (id: string) => (words as Record<string, number[]>)[id].map((t) => Math.round(t * FPS));

export const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);

// The closing line: 'd4' (Build conversationally, off the cuff, on the go.) or the shorter 'd4b' (Build conversationally, off the cuff.).
export const TAGLINE: 'd4' | 'd4b' = 'd4';
export const INTRO = 6; // a beat of picture and title before the first word

// Dictation, cut to the words: it starts, you speak (u1, a voice that isn't the narrator's) and the words appear as they are said,
// the review comes up, send.
const D_SAY = 2 + dur('g3') + GAP;
const D_REVIEW = D_SAY + dur('u1') + 14;
const D_SEND = D_REVIEW + 26;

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
    stills: [{ screen: 'dictation-starting', from: 0 }, { screen: 'dictation-listening', from: 5 }, { screen: 'dictation-review', from: D_REVIEW }], listen: { id: 'u1', screen: 'dictation-listening' },
    taps: [{ frame: D_SEND, x: 240, y: 254 }], frames: D_SEND + 8,
    caption: 'Talk the change through', lines: [{ id: 'g3', at: 2 }, { id: 'u1', at: D_SAY }, { id: 'g4', at: D_REVIEW + 2 }],
    shows: 'Dictation: starting, listening (the words appear as Hannah says them), the review screen, then Send',
  },
  working: { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'g5', at: 0 }], shows: 'A chat marked as working' },
  tasks: {
    clip: 'jobs2', footage: jobs2, hold: 18, caption: 'Tasks and background helpers', sub: ['What Claude is working on', 'Helpers and commands in the background', "Read a helper's history"],
    lines: [{ id: 'gnw', at: 6 }, { id: 'gw2', tap: 0, lead: 6 }],
    shows: 'Swipe to the tasks page, scroll to Background jobs, tap a helper agent and read its chat (read only)',
  },
  plan: { clip: 'plan', footage: plan, caption: 'Plans and files, as cards', lines: [{ id: 'g7', at: 0 }], shows: 'A plan card in a chat, scrolled up' },
  ringtour: {
    tour: 'rings', frames: 60, caption: 'Your usage, at a glance', sub: ['Weekly usage', 'Context', 'Some Claude Code plans: 5-hour limit'],
    lines: [{ id: 'g8', at: 4, }, { id: 'g8w' }, { id: 'g8c' }, { id: 'g8f' }],
    shows: 'A chat on the watch; the outer weekly ring, the dashed context ring and the five-hour bar under the badge are highlighted in turn',
  },
  usage: {
    clip: 'model', footage: model, from: 224, hold: 90, trim: 60, caption: 'The model badge', sub: ['Model and effort', 'Tap for usage in numbers'],
    lines: [{ id: 'g9', at: 0 }],
    shows: 'The chat on the watch, then the badge is tapped and the usage in numbers shows',
  },
  rings: { clip: 'settings', footage: settings, whole: true, caption: 'Rings and tile, your way', lines: [{ id: 'g10', at: 0 }], shows: 'Display settings: which rings and tile to show' },
  workers: {
    clip: 'workers', footage: workers, from: 14, whole: true, caption: 'Model, effort and helpers', sub: ['Pick a model and effort', 'Helpers and their limits'],
    lines: [{ id: 'gw1', at: 8 }, { id: 'g9b', tap: 0, lead: 54 }, { id: 'gw3' }],
    shows: 'The model screen: model and effort lists (an effort is tapped), then Background workers: Helpers, At once, Strongest model, Highest effort',
  },
  updates: { clip: 'updates', footage: updates, trim: 76, caption: 'See what needs you', lines: [{ id: 'g11', at: 0 }], shows: 'Swipe left to the Updates page (the list of chats)' },
  attention: {
    clip: 'updates', footage: updates, from: 70, hold: 166, trim: 28, caption: 'See what needs you', sub: ['Waiting chats come first', 'A red dot, a bold title, "Needs your answer"'],
    lines: [{ id: 'g12', at: 0 }], shows: 'The Updates page held: the chat that needs an answer is at the top with a red dot and a bold title; at the end of the line it is tapped and opens',
  },
  answer: {
    clip: 'answer', footage: answer, speed: 1.5, caption: 'Answer with a tap', lines: [{ id: 'gq', at: 2 }],
    shows: 'Claude asks two questions; options are tapped, then Send answer',
  },
  voice: {
    clip: 'voice', footage: voice, hold: 26, caption: 'Hear replies in any voice',
    lines: [{ id: 'g13', endTap: 0 }, { id: 't1', tap: 0, lead: -2 }, { id: 't3', tap: 1, lead: -2 }],
    shows: 'Voices screen: pick Daniel (agentic), then Nora (conversational)',
  },
  converse: {
    dim: 'convo', frames: 60, caption: 'Conversation mode', sub: ["Claude's reply is read aloud", 'The microphone opens by itself', 'Just talk back, hands free', 'Plain words on black save battery'],
    lines: [{ id: 'b1', at: 6 }, { id: 'ca1' }, { id: 'bm', after: 8 }, { id: 'u2', after: 6 }, { id: 'ca2', after: 56 }, { id: 'b2', after: 12 }],
    shows: 'The watch dimmed in conversation mode: Your turn, Reading (Claude, William), the microphone opens by itself (Listening), Hannah answers (words as said), Sending, Claude is working, Reading, Your turn',
  },
  match: {
    clip: 'match', footage: match, trim: 170, caption: 'Voice match', sub: ['Only your voice counts', 'Record a sample once', 'Strictness is yours to set'],
    lines: [{ id: 'm1', at: 6 }], shows: 'Settings scrolls to Voice match',
  },
  enrol: {
    stills: [{ screen: 'dictation-enroll', from: 0 }], taps: [], frames: 60, caption: 'Record your voice once', sub: ['Read the passage aloud', 'About 15 seconds'],
    lines: [{ id: 'm2', at: 4 }], shows: 'The recording screen: the passage to read, Cancel and Send',
  },
  match2: {
    clip: 'match', footage: match, from: 150, trim: 130, caption: 'Voice match', sub: ['Strictness is yours to set', 'The voiceprint stays on your computer'],
    lines: [{ id: 'm4', at: 6 }, { id: 'm3' }], shows: 'Settings: Match strictness',
  },
  plugin: {
    diagram: 'plugin', frames: 60, caption: 'Your terminal sessions, too', sub: ['Permission prompts: allow or deny', "Claude's questions", 'Session start'],
    lines: [{ id: 'p1', at: 4, }, { id: 'p2' }, { id: 'p3' }],
    shows: 'Diagram: Claude Code in a terminal, the plugin hooks, the bridge, the watch; permission prompts, questions, session start',
  },
  relay: {
    diagram: 'relay', frames: 60, caption: 'On the go', sub: ['Watch to phone', 'Phone to your computer', 'Home Wi-Fi or a private network'],
    lines: [{ id: 'd1a', at: 4, }, { id: 'd1b' }], shows: 'Diagram: watch, phone, your computer',
  },
  privacy: {
    diagram: 'privacy', frames: 60, caption: 'Private, on your own computer',
    sub: ['Bridge, dictation and voices run locally', 'No Cuff Code server, no telemetry', 'Your own Claude account (or several)'],
    lines: [{ id: 'd2a', at: 4, }, { id: 'd2b' }, { id: 'd2c' }], shows: 'Diagram: what runs on your computer; Anthropic; no Cuff Code server, no telemetry',
  },
  themes: { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'd3', at: 0, }], shows: 'Theme picker: Indigo, then Mint' },
  creative: {
    dim: 'demo', frames: 60, caption: 'Not just for code', sub: ['Creative work, too', 'This video was made in a conversation'],
    lines: [{ id: 'n1', at: 6, }], shows: 'A dimmed chat titled Demo video, Claude is working',
  },
  end: { end: true, caption: '', lines: [{ id: TAGLINE, at: 2, }], shows: 'End card: name, tagline, repository, small print' },
};

export const FULL = ['browse', 'newchat', 'dictation', 'working', 'plan', 'ringtour', 'usage', 'rings', 'workers', 'tasks', 'updates', 'attention', 'answer', 'voice', 'converse', 'match', 'enrol', 'match2', 'plugin', 'relay', 'privacy', 'themes', 'creative', 'end'];

export const holdOf = (s: Scene) => ('clip' in s ? s.hold ?? 0 : 0);
export const fromOf = (s: Scene) => ('clip' in s ? s.from ?? 0 : 0);
export const speedOf = (s: Scene) => ('clip' in s ? s.speed ?? 1 : 1);
export const framesOf = (s: Scene) => ('clip' in s ? Math.ceil(Math.min(s.footage.frames - fromOf(s), s.trim ?? 1e9) / speedOf(s)) + holdOf(s) : 'end' in s ? 0 : s.frames);
export const tapsOf = (s: Scene): Tap[] => ('clip' in s ? s.footage.taps.filter((t) => s.trim === undefined || t.frame - fromOf(s) < s.trim).map((t) => ({ ...t, frame: Math.round((t.frame - fromOf(s)) / speedOf(s)) + holdOf(s) })) : 'taps' in s ? s.taps : []);

/** Where everything lands for a list of scene ids. Each scene lasts as long as its footage, or until most of its last line is said
 *  (a line may run on into the next scene: the next feature starts while it lands); lines never overlap, so a line waits for the one before it. */
export const layout = (ids: string[]) => {
  const scenes = ids.map((id) => SCENE_DEFS[id]);
  const starts: number[] = [];
  const placed: { id: string; at: number }[][] = [];
  const lens: number[] = [];
  const talk: { at: number; role: string; name: string }[] = [];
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
      else want = 0;
      const when = Math.max(want, spoken + GAP + (l.after ?? 0) - at, 0);
      here.push({ id: l.id, at: when });
      talk.push({ at: at + when, role: role(l.id), name: speaker(l.id) });
      spans.push({ id: l.id, scene: ids[i], from: at + when, to: at + when + dur(l.id) });
      spoken = at + when + dur(l.id);
    }
    placed.push(here);
    const last = here[here.length - 1];
    // The picture stays until the last line has been said (a few frames of it may run into the fade to the next scene), so a line is
    // never over the next topic's picture, and the next scene's first line starts a beat after its picture appears.
    const need = last.at + dur(last.id) + 4;
    const len = 'end' in s ? last.at + dur(last.id) + 22 : Math.max(framesOf(s), need, ('diagram' in s || 'dim' in s || 'tour' in s) ? 60 : 0);
    lens.push(len);
    at += len - CUT;
  });
  const total = Math.max(at + CUT, spoken + 20);
  return { scenes, starts, placed, lens, talk, total, spans };
};

export const totalFor = (ids: string[]) => layout(ids).total;
