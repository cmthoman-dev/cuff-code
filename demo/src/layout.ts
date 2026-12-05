// Where everything lands: the scenes, their narration, and the timing. No React or Remotion in here, so cues.js can read it too.
import durations from './durations.json';
import words from './words.json';
import levels from './levels.json';
import { LINES } from '../lines';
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
// A moment in the narration: a line, a word of it (the word itself, or its place in the line) and a few frames more or less.
// The picture is cued to these, so a box, a caption line or a highlight comes in as its word is said.
export type Cue = [id: string, word?: string | number, plus?: number];
// A highlight on the watch: an outline around a row of the screen (x, y, w, h in the 480 px screen) from one cue to another
// (to the end of the scene without `off`). Only over a picture that is standing still.
export type Spot = { on: Cue; off?: Cue; x: number; y: number; w: number; h: number };

// A scene is self-contained: its picture (footage of the real watch app; stills of the guide's pictures; a drawn diagram; or the end
// card), a caption and its narration. Footage: `hold` frames of the first picture come before it starts; `from` and `trim` choose the
// part; `skip` leaves out footage frames [a, b) (a wait with nothing moving); `pause` stops on a frame for some frames (so a tap waits
// for its word); `speed` plays it faster. `subCue` says when each line of `sub` comes in (otherwise one after another at the start).
// `len` fixes how long the picture stays whatever is being said, and a scene with no lines carries on under the line before it: that
// is how one long line gets more than one picture.
export type Scene = { caption: string; sub?: string[]; subCue?: (Cue | null)[]; spots?: Spot[]; lines: Line[]; shows: string; len?: number } & (
  | { clip: string; footage: Footage; hold?: number; trim?: number; from?: number; speed?: number; skip?: [number, number][]; pause?: [number, number][] }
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
/** When each word of a line starts, in frames from the line's start (words.py heard them). */
export const wordFrames = (id: string) => (words as Record<string, number[]>)[id].map((t) => Math.round(t * FPS));
const plain = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');
/** The frame, from its line's start, at which a word is said: the word itself (its first time in the line) or its place in the line. */
export const wordAt = (id: string, word: string | number = 0) => {
  const n = typeof word === 'number' ? word : LINES[id].text.split(' ').findIndex((w: string) => plain(w) === plain(word));
  if (n < 0) throw new Error(`"${word}" is not a word of line ${id}`);
  return wordFrames(id)[n];
};
/** How loud each line is played, so that no voice is louder than another (levels.js measured them). */
export const level = (id: string) => (levels as Record<string, number>)[id] ?? 1;

export const dur = (id: string) => Math.ceil((durations as Record<string, number>)[id] * FPS);

// The closing line: 'd4' (Build conversationally, off the cuff, on the go.) or the shorter 'd4b' (Build conversationally, off the cuff.).
export const TAGLINE: 'd4' | 'd4b' = 'd4';
export const INTRO = 6; // a beat of picture and title before the first word
export const OUTRO = 105; // the end card stays this long after the last word: time to read it, and for the music to come to its end
// Where a scene's first line starts: a line waits for the one before it, which ends as its own scene fades, so this is the earliest.
const L = CUT;

// Dictation, cut to the words: it starts, you speak (u1, a voice that isn't the narrator's) and the words appear as they are said,
// the review comes up, send.
const D_SAY = L + dur('g3') + GAP;
const D_REVIEW = D_SAY + dur('u1') + 14;
const D_SEND = D_REVIEW + 26;

// The Updates page has one long line (g11) and three pictures: the page itself while it is introduced; then, as "Open it by swiping
// left" is said, a chat and the two swipes that reach the page; and the page again. U_CHAT is where the chat comes in, in frames of
// the first of them; the first swipe starts 8 frames into its footage.
const U_CHAT = L + wordAt('g11', 'Open') - 18;
const U_SWIPE = L + wordAt('g11', 'swiping') - 2;

// The model screen scrolls without a stop from the usage figures through the model and effort lists to the helpers' limits, so its
// three lines are placed on the footage by its start: W_HOLD frames of the top of the screen first.
const W_HOLD = 55;
const W_G9B = L + dur('gw1') + GAP;

export const SCENE_DEFS: Record<string, Scene> = {
  browse: {
    clip: 'browse', footage: browse, hold: INTRO, caption: 'Claude Code, on your wrist', lines: [{ id: 'g1', at: INTRO + 2 }],
    shows: 'The watch app: Home scrolls to a project and opens a chat',
  },
  newchat: {
    // The taps wait for their words: Claude Code as it is named, the folder so that its threads show at "new or existing session".
    clip: 'newchat', footage: newchat, pause: [[76, L + dur('g2a') + GAP + wordAt('g2b', 'Claude') - 78], [92, wordAt('g2b', 'new') - wordAt('g2b', 'Claude') - 27]],
    caption: 'Start a chat, or a session in any folder', lines: [{ id: 'g2a', at: L }, { id: 'g2b' }],
    shows: 'New chat, then Claude Code (tapped as it is named), then a folder and its threads',
  },
  dictation: {
    stills: [{ screen: 'dictation-starting', from: 0 }, { screen: 'dictation-listening', from: 5 }, { screen: 'dictation-review', from: D_REVIEW }], listen: { id: 'u1', screen: 'dictation-listening' },
    taps: [{ frame: D_SEND, x: 240, y: 254 }], frames: D_SEND + 8,
    caption: 'Talk the change through', lines: [{ id: 'g3', at: L }, { id: 'u1', at: D_SAY }, { id: 'g4', at: D_REVIEW + 2 }],
    shows: 'Dictation: starting, listening (the words appear as Hannah says them), the review screen, then Send',
  },
  working: { clip: 'working', footage: working, caption: 'Claude keeps working on your computer', lines: [{ id: 'g5', at: L }], shows: 'A chat marked as working' },
  plan: { clip: 'plan', footage: plan, caption: 'Plans and files, as cards', lines: [{ id: 'g7', at: L }], shows: 'A file card in a chat, scrolled up to the plan card above it' },
  ringtour: {
    tour: 'rings', frames: 60, caption: 'Your usage, at a glance', sub: ['Weekly usage', 'Context', 'Some Claude Code plans: 5-hour limit'],
    lines: [{ id: 'g8', at: L }, { id: 'g8w' }, { id: 'g8c' }, { id: 'g8f' }],
    shows: 'A chat on the watch; the outer weekly ring, the dashed context ring and the five-hour bar under the badge are highlighted in turn',
  },
  usage: {
    // The badge is tapped (12 frames into the footage) as "Tap it" is said.
    clip: 'model', footage: model, from: 224, hold: L + wordAt('g9', 'Tap') - 12, trim: 60, caption: 'The model badge',
    sub: ['Model and effort', 'Tap for usage in numbers'], subCue: [['g9', 'shows'], ['g9', 'Tap']],
    spots: [{ on: ['g9', 'badge'], off: ['g9', 'Tap', -8], x: 190, y: 16, w: 100, h: 40 }],
    lines: [{ id: 'g9', at: L }],
    shows: 'The chat on the watch with the badge outlined; the badge is tapped as "Tap it" is said and the usage in numbers shows',
  },
  rings: {
    // The settings scroll to the ring rows as "you choose what the rings show" is said.
    clip: 'settings', footage: settings, hold: L + wordAt('g10', 'you') - 44, caption: 'Rings and tile, your way',
    spots: [
      { on: ['g10', 'show.'], off: ['g10', 11, -4], x: 14, y: 256, w: 452, h: 218 },
      { on: ['g10', 'tile', -6], x: 14, y: 256, w: 452, h: 106 },
    ],
    lines: [{ id: 'g10', at: L }],
    shows: 'Display settings scroll to the ring rows as they are named; "Weekly usage ring: On, app and tile" is outlined at "tile"',
  },
  workers: {
    clip: 'workers', footage: workers, from: 14, hold: W_HOLD, skip: [[366, 446]], caption: 'Model, effort and helpers',
    sub: ['Pick a model and effort', 'Helpers and their limits'], subCue: [['g9b'], ['gw3']],
    lines: [{ id: 'gw1', at: L }, { id: 'g9b', at: W_G9B }, { id: 'gw3' }],
    shows: 'The model screen: usage figures; the model list at "a different model", the effort list at "effort" (one is tapped at "for the current conversation"); then Background workers: Helpers and At once at "how many helpers", Strongest model at "which models", Highest effort at "at what effort"',
  },
  tasks: {
    clip: 'jobs2', footage: jobs2, hold: 18, pause: [[150, 8]], caption: 'Tasks and background helpers',
    sub: ['What Claude is working on', 'Helpers and commands in the background', "Read a helper's history"], subCue: [['gnw', 'tasks'], ['gnw', 'background'], ['gw2']],
    lines: [{ id: 'gnw', at: L }, { id: 'gw2', tap: 0, lead: 17 }],
    shows: 'Swipe to the tasks page, scroll to Background jobs, tap a helper agent (at "helper") and read its chat (read only)',
  },
  updates: {
    clip: 'updates', footage: updates, from: 44, trim: 34, len: U_CHAT + CUT, caption: 'See what needs you', lines: [{ id: 'g11', at: L }],
    shows: 'The Updates page (the list of chats) while it is introduced',
  },
  swipe: {
    clip: 'updates', footage: updates, hold: U_SWIPE - U_CHAT - 8, trim: 76, len: L + dur('g11') + 4 - U_CHAT, caption: 'See what needs you', lines: [],
    shows: 'A chat; as "swiping left" is said it is swiped left twice, past the tasks page, to the Updates page',
  },
  attention: {
    // The page stays for the whole line, then the waiting chat is tapped and the cut to its question follows the tap.
    clip: 'updates', footage: updates, from: 70, hold: L + dur('g12') - 6, trim: 17, caption: 'See what needs you',
    sub: ['Waiting chats come first', 'A red dot, a bold title, "Needs your answer"'], subCue: [['g12', 'show'], ['g12', 'indicator']],
    spots: [{ on: ['g12', 'indicator', -4], x: 14, y: 158, w: 452, h: 166 }],
    lines: [{ id: 'g12', at: L }], shows: 'The Updates page held: the chat that needs an answer is at the top with a red dot and a bold title (outlined at "indicator"); at the end of the line it is tapped',
  },
  answer: {
    clip: 'answer', footage: answer, speed: 1.5, caption: 'Answer with a tap', lines: [{ id: 'gq', at: L }],
    shows: 'Claude asks two questions; options are tapped, then Send answer',
  },
  voice: {
    // Daniel is tapped as the narrator's line ends, and speaks; the list moves on to Nora as he finishes.
    clip: 'voice', footage: voice, hold: 26, caption: 'Hear replies in any voice',
    lines: [{ id: 'g13', endTap: 0 }, { id: 't1', tap: 0, lead: -2 }, { id: 't3', tap: 1, lead: -2 }],
    shows: 'Voices screen: pick Daniel (agentic), then Nora (conversational)',
  },
  converse: {
    dim: 'convo', frames: 60, caption: 'Conversation mode', sub: ["Claude's reply is read aloud", 'The microphone opens by itself', 'Just talk back, hands free', 'Plain words on black save battery'],
    subCue: [['ca1'], ['bm', 'the'], ['u2'], ['b2']],
    lines: [{ id: 'b1', at: L }, { id: 'ca1' }, { id: 'bm', after: 8 }, { id: 'u2', after: 6 }, { id: 'ca2', after: 56 }, { id: 'b2', after: 12 }],
    shows: 'The watch dimmed in conversation mode: Your turn, Reading (Claude, William), the microphone opens by itself (Listening), Hannah answers (words as said), Sending, Claude is working, Reading, Your turn',
  },
  match: {
    // The settings come to rest on Voice match (94 frames in) as it is named.
    clip: 'match', footage: match, hold: L + wordAt('m1', 'Voice') - 94, trim: 160, caption: 'Voice match', sub: ['Only your voice counts'], subCue: [['m1', 'Voice']],
    spots: [{ on: ['m1', 'Voice'], x: 14, y: 192, w: 452, h: 106 }],
    lines: [{ id: 'm1', at: L }], shows: 'Settings scrolls to Voice match, which is outlined as it is named',
  },
  enrol: {
    stills: [{ screen: 'dictation-enroll', from: 0 }], taps: [], frames: 60, caption: 'Record your voice once', sub: ['Read the passage aloud', 'About 15 seconds'], subCue: [['m2', 'Record'], ['m2', '15']],
    lines: [{ id: 'm2', at: L }], shows: 'The recording screen: the passage to read, Cancel and Send',
  },
  match2: {
    clip: 'match', footage: match, from: 150, trim: 130, caption: 'Voice match', sub: ['Strictness is yours to set', 'The voiceprint stays on your computer'], subCue: [['m4', 'strictness'], ['m3']],
    spots: [{ on: ['m4', 'level', 8], off: ['m3', 0, -6], x: 14, y: 192, w: 452, h: 106 }],
    lines: [{ id: 'm4', at: L }, { id: 'm3' }], shows: 'Settings: Match strictness, outlined while it is described',
  },
  plugin: {
    diagram: 'plugin', frames: 60, caption: 'Your terminal sessions, too', sub: ['Permission prompts: allow or deny', "Claude's questions", 'Session start'],
    subCue: [['p2', 'permission'], ['p3', "Claude's"], ['p3', 'start']],
    lines: [{ id: 'p1', at: L }, { id: 'p2' }, { id: 'p3' }],
    shows: 'Diagram, each box as it is named: Claude Code in a terminal, the plugin hooks, the bridge, the watch; permission prompts, questions, session start',
  },
  relay: {
    diagram: 'relay', frames: 60, caption: 'On the go', sub: ['Watch to phone', 'Phone to your computer', 'Home Wi-Fi or a private network'],
    subCue: [['d1a', 'through'], ['d1b', 'reach'], ['d1b', 'Pass']],
    lines: [{ id: 'd1a', at: L }, { id: 'd1b' }], shows: 'Diagram, each box as it is named: watch, phone, your computer',
  },
  privacy: {
    diagram: 'privacy', frames: 60, caption: 'Private, on your own computer',
    sub: ['Bridge, dictation and voices run locally', 'Your own Claude account (or several)', 'No Cuff Code server, no telemetry'],
    subCue: [['d2a', 'The'], ['d2b', 'using'], ['d2c']],
    lines: [{ id: 'd2a', at: L }, { id: 'd2b' }, { id: 'd2c' }], shows: 'Diagram, each box as it is named: what runs on your computer; Anthropic; no Cuff Code server, no telemetry',
  },
  themes: { clip: 'themes', footage: themes, caption: 'Six colour themes', lines: [{ id: 'd3', at: L }], shows: 'Theme picker: Indigo, then Mint' },
  creative: {
    dim: 'demo', frames: 60, caption: 'Not just for code', sub: ['Creative work, too', 'This video was made in a conversation'], subCue: [['n1', 'just'], ['n1', 'this']],
    lines: [{ id: 'n1', at: L }], shows: 'A dimmed chat titled Demo video, Claude is working',
  },
  end: { end: true, caption: '', lines: [{ id: TAGLINE, at: L }], shows: 'End card: name, tagline, repository, small print' },
};

export const FULL = ['browse', 'newchat', 'dictation', 'working', 'plan', 'ringtour', 'usage', 'rings', 'workers', 'tasks', 'updates', 'swipe', 'attention', 'answer', 'voice', 'converse', 'match', 'enrol', 'match2', 'plugin', 'relay', 'privacy', 'themes', 'creative', 'end'];

export const holdOf = (s: Scene) => ('clip' in s ? s.hold ?? 0 : 0);
export const fromOf = (s: Scene) => ('clip' in s ? s.from ?? 0 : 0);
export const speedOf = (s: Scene) => ('clip' in s ? s.speed ?? 1 : 1);
const SEQ = new WeakMap<Scene, number[]>();
/** The footage frames a clip scene plays, in order: its part of the footage, without what `skip` leaves out, stopping where `pause` says. */
export const seqOf = (s: Scene): number[] => {
  if (!('clip' in s)) return [];
  let seq = SEQ.get(s);
  if (!seq) {
    seq = [];
    const end = fromOf(s) + Math.min(s.footage.frames - fromOf(s), s.trim ?? 1e9);
    for (let f = fromOf(s); f < end; f++) {
      if (s.skip?.some(([a, b]) => f >= a && f < b)) continue;
      for (let k = (s.pause?.find(([at]) => at === f)?.[1] ?? 0) + 1; k > 0; k--) seq.push(f);
    }
    SEQ.set(s, seq);
  }
  return seq;
};
/** The footage frame on screen at a frame of a clip scene (past the end of its footage, a scene holds the last frame). */
export const footageAt = (s: Scene, f: number) => { const seq = seqOf(s); return seq[Math.min(Math.floor(Math.max(f - holdOf(s), 0) * speedOf(s)), seq.length - 1)]; };
export const framesOf = (s: Scene) => ('clip' in s ? Math.ceil(seqOf(s).length / speedOf(s)) + holdOf(s) : 'end' in s ? 0 : s.frames);
export const tapsOf = (s: Scene): Tap[] => ('clip' in s
  ? s.footage.taps.filter((t) => seqOf(s).includes(t.frame)).map((t) => ({ ...t, frame: Math.round(seqOf(s).lastIndexOf(t.frame) / speedOf(s)) + holdOf(s) }))
  : 'taps' in s ? s.taps : []);

/** Where everything lands for a list of scene ids. Each scene lasts as long as its footage and until its last line has been said
 *  (or `len`); lines never overlap, so a line waits for the one before it. */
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
    const need = last ? last.at + dur(last.id) + 4 : 0;
    const len = s.len ?? ('end' in s ? last.at + dur(last.id) + OUTRO : Math.max(framesOf(s), need, ('diagram' in s || 'dim' in s || 'tour' in s) ? 60 : 0));
    lens.push(len);
    at += len - CUT;
  });
  const total = Math.max(at + CUT, spoken + 20);
  /** A cue's frame in scene i's own frames (the line may have started in a scene before it). */
  const when = (i: number, [id, word, plus]: Cue) => {
    const sp = spans.find((x) => x.id === id);
    if (!sp) throw new Error(`scene ${ids[i]} is cued to line ${id}, which is not in this cut`);
    return sp.from - starts[i] + wordAt(id, word ?? 0) + (plus ?? 0);
  };
  return { scenes, starts, placed, lens, talk, total, spans, when };
};

export const totalFor = (ids: string[]) => layout(ids).total;
