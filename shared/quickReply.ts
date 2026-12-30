/**
 * Quick view: the short version an agent writes at the head of its last message,
 * as a fenced block tagged `quick` holding one JSON object. The bridge takes the
 * block out as the message arrives (`takeQuick`) and stores it beside the text, so
 * everything that reads replies sees only the full one. Pure.
 *
 * It is the answer as a title, a sentence or two on it, and a list of the few things
 * to choose from, do or know. Each of those has a name, and says the rest as text.
 */

/**
 * What a fact is besides said. A reply's: verified, not verified, for the user to do, a risk.
 * A plan's: what changes, what stays as it is, what was decided for the user, its risk, and
 * how it is checked.
 */
export type QuickState = 'checked' | 'unchecked' | 'you' | 'risk' | 'change' | 'same' | 'decided' | 'check';

export interface QuickFact {
  /** What it is about: "Cause", "Website". Absent when the agent gave none. */
  title?: string;
  text: string;
  state?: QuickState;
}

export interface QuickOption {
  /** The choice by its name, which is also what a tap on it says. */
  title: string;
  /** What happens then. */
  text?: string;
  /** The one the agent recommends. */
  pick?: boolean;
}

export interface QuickNumber {
  title: string;
  now: string;
  was?: string;
}

export interface QuickStep {
  do: string;
  /** A command to run, exactly as typed. */
  run?: string;
  sub?: string;
}

export interface QuickReply {
  /** The answer in a few words, which stand alone. */
  title: string;
  /** What else matters about it, in a sentence or two. */
  text?: string;
  /** Up to three of a reply. A plan has more: it is told whole in them. */
  facts?: QuickFact[];
  /** The things the user asked for, all by name: "Lavender, 24". */
  list?: string[];
  options?: QuickOption[];
  numbers?: QuickNumber[];
  steps?: QuickStep[];
  /** The title of words to use as they are; those are the reply's first quote or code block. */
  copy?: string;
  /** What the agent asks the user, last of all. */
  ask?: string;
  /** How many further items only the full reply lists. */
  more?: number;
  /** The work goes on by itself. */
  wait?: boolean;
}

export interface TakenQuick {
  /** The message without its block. The very same string when it had none. */
  text: string;
  quick?: QuickReply;
}

/** Words an agent may write before the block, despite being told to start with it. */
const PREFACE_MAX = 200;
/** How many facts or numbers a reply shows. */
export const QUICK_ITEMS_MAX = 3;
/** More than a plan needs; past it this is no longer the short version. */
const FACTS_MAX = 8;
/** More choices or steps than this are not short, and cutting them would hide a decision. */
const ROWS_MAX = 12;
/** Names are short, so more of them fit; past it the rest is counted in `more`. */
const NAMES_MAX = 20;
const RUN_MAX = 500;

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\n]*)$/m;

/**
 * Takes the `quick` block off a message. Only the message's first fence counts, after
 * at most a short preface. A broken or unfinished block is dropped, unless nothing
 * else was written. While the message is `streaming`, a half-written one is hidden.
 */
export function takeQuick(text: string, streaming = false): TakenQuick {
  const open = FENCE.exec(text);
  if (!open) return streaming ? { text: withoutFenceStart(text) } : { text };
  const before = text.slice(0, open.index);
  if (before.trim().length > PREFACE_MAX) return { text };
  const info = open[2].trim().toLowerCase();
  const infoDone = open.index + open[0].length < text.length;
  if (streaming && !infoDone && 'quick'.startsWith(info)) return { text: before.trimEnd() };
  if (!/^quick\b/.test(info)) return { text };

  const start = open.index + open[0].length + 1;
  const inner = text.slice(start);
  const fence = open[1];
  const close = new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t]*$`, 'm').exec(inner);
  let block: string;
  let after: string;
  if (close) {
    block = inner.slice(0, close.index);
    after = inner.slice(close.index + close[0].length);
  } else {
    if (streaming) return { text: before.trimEnd() };
    // The closing fence was forgotten: the object still says where the block ends.
    const end = objectEnd(inner);
    if (end < 0) {
      const gap = inner.search(/\n[ \t]*\n/);
      block = '';
      after = gap < 0 ? '' : inner.slice(gap);
    } else {
      block = inner.slice(0, end);
      after = inner.slice(end);
    }
  }
  const rest = [before.trim(), after.replace(/^\s*\n/, '').trimEnd()].filter((part) => part.trim()).join('\n\n');
  const quick = readQuick(parseJson(block), copyBlock(rest) !== null);
  // Nothing but a broken block: better its raw text than an empty reply.
  if (!quick && !rest && !streaming) return { text };
  return quick ? { text: rest, quick } : { text: rest };
}

/** A streaming tail that may be about to become the block's fence ("`", "``", "```"). */
function withoutFenceStart(text: string): string {
  const m = /(?:^|\n) {0,3}(?:`{1,2}|~{1,2})$/.exec(text);
  return m && text.slice(0, m.index).trim().length <= PREFACE_MAX ? text.slice(0, m.index).trimEnd() : text;
}

/** Index just past the first balanced JSON object, or -1. */
function objectEnd(text: string): number {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
    else if (depth === 0 && c.trim()) return -1;
  }
  return -1;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One line of plain words: no Markdown is rendered in it, and speech must not read any. */
function plain(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A name for something: a full stop or a colon after it is dropped. */
function heading(value: unknown, max: number): string | undefined {
  const text = plain(value, max);
  return text && /[^.][.:]$/.test(text) && !/[.!?] /.test(text) ? text.slice(0, -1) : text;
}

function parseJson(block: string): unknown {
  try {
    return JSON.parse(block);
  } catch {
    try {
      return JSON.parse(block.replace(/,(\s*[}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

/** The items of a list, or null when one of them is unusable. */
function rows<T>(value: unknown, read: (item: Record<string, unknown>) => T | null): T[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const item of value) {
    const row = isObject(item) ? read(item) : null;
    if (!row) return null;
    out.push(row);
  }
  return out;
}

/** What a state says in words: the title of a fact that has none, and a title that has the state by itself. */
export const QUICK_STATE_TITLES: Record<QuickState, string> = {
  checked: 'Checked',
  unchecked: 'Not checked',
  you: 'For you',
  risk: 'Risk',
  change: 'What changes',
  same: 'What stays the same',
  decided: 'Decided for you',
  check: 'How I check it',
};
const STATES = Object.keys(QUICK_STATE_TITLES) as QuickState[];
/** Those of a plan's facts that may speak against it. */
const AGAINST: readonly (QuickState | undefined)[] = ['same', 'risk', 'you', 'unchecked'];

/**
 * What earlier versions of the note asked for: one sentence, `say`, in place of title and
 * text; a plan's `parts`, and `boxes` whose words came in two halves. Transcripts have
 * them, and so does a running session's memory.
 */
const headOf = (raw: Record<string, unknown>): unknown[] =>
  raw.title === undefined ? [raw.say, raw.text] : [raw.title, raw.text ?? raw.say];
const factsOf = (raw: Record<string, unknown>): unknown =>
  raw.facts ?? (raw.parts || raw.boxes ? [raw.parts ?? [], raw.boxes ?? []].flat() : undefined);
const halves = (item: Record<string, unknown>): string => [item.main, item.sub].filter(Boolean).join(', ');

function readFact(item: Record<string, unknown>): QuickFact | null {
  const title = heading(item.title ?? item.label, 60);
  const text = plain(item.text ?? halves(item), 800);
  const state =
    STATES.find((s) => s === item.state) ??
    (text ? STATES.find((s) => QUICK_STATE_TITLES[s].toLowerCase() === title?.toLowerCase()) : undefined);
  // One string alone is the fact, whatever it was called.
  const said = text ?? title;
  if (!said) return null;
  const about = text ? (title ?? (state && QUICK_STATE_TITLES[state])) : state && QUICK_STATE_TITLES[state];
  return { ...(about ? { title: about } : {}), text: said, ...(state ? { state } : {}) };
}

/** Names, however they were written: as strings, or as rows with a title. */
function readNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => heading(isObject(item) ? (item.title ?? item.name ?? item.text) : item, 100) ?? []);
}

function readQuick(raw: unknown, hasCopy: boolean): QuickReply | undefined {
  if (!isObject(raw)) return undefined;
  const [head, body] = headOf(raw);
  const title = heading(head, 300) ?? heading(body, 300);
  // One that only says the title again says nothing.
  const text = heading(body, 300) === title ? undefined : plain(body, 600);
  const facts = rows<QuickFact>(factsOf(raw), readFact);
  const options = rows<QuickOption>(raw.options, (item) => {
    const title = heading(item.title ?? item.main, 120);
    if (!title) return null;
    const text = plain(item.text ?? item.sub, 200);
    return { title, ...(text ? { text } : {}), ...(item.pick === true ? { pick: true } : {}) };
  });
  const numbers = rows<QuickNumber>(raw.numbers, (item) => {
    const title = heading(item.title ?? item.label, 40);
    const now = plain(item.now, 24);
    if (!title || !now) return null;
    const was = plain(item.was, 24);
    return { title, now, ...(was ? { was } : {}) };
  });
  const steps = rows<QuickStep>(raw.steps, (item) => {
    const text = plain(item.do, 160);
    if (!text) return null;
    const run = typeof item.run === 'string' ? item.run.trim() : '';
    // A clipped command is worse than none.
    if (run.length > RUN_MAX) return null;
    const sub = plain(item.sub, 160);
    return { do: text, ...(run ? { run } : {}), ...(sub ? { sub } : {}) };
  });
  if (!title || !facts || !options || !numbers || !steps) return undefined;
  if (options.length > ROWS_MAX || steps.length > ROWS_MAX) return undefined;

  const list = readNames(raw.list);
  const copy = hasCopy ? heading(raw.copy, 40) : undefined;
  const ask = plain(raw.ask, 200);
  const told = typeof raw.more === 'number' && raw.more >= 1 ? Math.floor(raw.more) : 0;
  const more =
    told +
    Math.max(0, facts.length - FACTS_MAX) +
    Math.max(0, list.length - NAMES_MAX) +
    Math.max(0, numbers.length - QUICK_ITEMS_MAX);
  return {
    title,
    ...(text ? { text } : {}),
    ...(facts.length ? { facts: facts.slice(0, FACTS_MAX) } : {}),
    ...(list.length ? { list: list.slice(0, NAMES_MAX) } : {}),
    ...(options.length ? { options } : {}),
    ...(numbers.length ? { numbers: numbers.slice(0, QUICK_ITEMS_MAX) } : {}),
    ...(steps.length ? { steps } : {}),
    ...(copy ? { copy } : {}),
    ...(ask ? { ask } : {}),
    ...(more ? { more } : {}),
    ...(raw.wait === true ? { wait: true } : {}),
  };
}

const read = new WeakMap<object, QuickReply | undefined>();

/** A short version out of a transcript. One that cannot be read is none: the reply stays full. */
export function storedQuick(value: unknown): QuickReply | undefined {
  if (!isObject(value)) return undefined;
  if (!read.has(value)) read.set(value, readQuick(value, true));
  return read.get(value);
}

/** The reply's first quote or code block, as the text to use word for word. */
export function copyBlock(body: string): string | null {
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) {
      const close = new RegExp(`^ {0,3}\\${fence[1][0]}{${fence[1].length},}[ \\t]*$`);
      let end = i + 1;
      while (end < lines.length && !close.test(lines[end])) end++;
      return lines.slice(i + 1, end).join('\n').trim() || null;
    }
    if (/^ {0,3}>/.test(lines[i])) {
      let end = i;
      while (end < lines.length && /^ {0,3}>/.test(lines[end])) end++;
      return lines.slice(i, end).map((line) => line.replace(/^ {0,3}> ?/, '')).join('\n').trim() || null;
    }
  }
  return null;
}

/**
 * A plan's facts where there is little room, and for the ear: those that may speak against
 * it. All of a reply's, which are few.
 */
export function keyFacts(quick: QuickReply): QuickFact[] {
  const facts = quick.facts ?? [];
  if (facts.length <= QUICK_ITEMS_MAX) return facts;
  const against = facts.filter((fact) => AGAINST.includes(fact.state));
  return against.length ? against.slice(0, QUICK_ITEMS_MAX) : facts.slice(0, 2);
}

/** The short version as text: what copying it gives, and the reply when nothing else was written. */
export function quickText(quick: QuickReply): string {
  const lines = [
    ...(quick.list ?? []).map((name) => `- ${name}`),
    ...(quick.facts ?? []).map((f) => `- ${f.title ? `${f.title}: ` : ''}${f.text}`),
    ...(quick.numbers ?? []).map((n) => `- ${n.title}: ${n.now}${n.was ? ` (was ${n.was})` : ''}`),
    ...(quick.options ?? []).map((o, i) => `${i + 1}. ${o.title}${o.pick ? ' (my pick)' : ''}${o.text ? `: ${o.text}` : ''}`),
    ...(quick.steps ?? []).map((s, i) => `${i + 1}. ${s.do}${s.run ? `: \`${s.run}\`` : ''}${s.sub ? ` (${s.sub})` : ''}`),
  ];
  return [quick.title, quick.text, lines.join('\n'), quick.ask].filter(Boolean).join('\n\n');
}

const sentence = (text: string): string => (/[.!?…:]$/.test(text) ? text : `${text}.`);

/** The short version read aloud: its words, making sense without seeing it. */
export function spokenLine(quick: QuickReply): string {
  const parts = [
    quick.title,
    ...(quick.text ? [quick.text] : []),
    ...(quick.list ? [quick.list.join('; ')] : []),
    ...keyFacts(quick).map((f) => `${f.title ? `${f.title}: ` : ''}${f.text}`),
    ...(quick.numbers ?? []).map((n) => `${n.title}: ${n.now}${n.was ? `, was ${n.was}` : ''}`),
    ...(quick.options ?? []).flatMap((o, i) => [`Option ${i + 1}${o.pick ? ', my pick' : ''}: ${o.title}`, ...(o.text ? [o.text] : [])]),
    ...(quick.steps ?? []).flatMap((s, i) => [`Step ${i + 1}: ${s.do}${s.run ? `, ${s.run}` : ''}`, ...(s.sub ? [s.sub] : [])]),
    ...(quick.copy ? [`${quick.copy}: ready to copy in the chat`] : []),
    ...(quick.more ? [`${quick.more} more in the full reply`] : []),
    ...(quick.ask ? [quick.ask] : []),
  ];
  return parts.map(sentence).join(' ');
}
