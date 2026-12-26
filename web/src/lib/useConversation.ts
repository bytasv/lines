/**
 * Conversation mode: talk to the agent and hear the answers, hands-free.
 *
 * One engine per tab, outside React. It holds the mic for the whole mode (one
 * `getUserMedia`, taken in the Conversation button's click), cuts utterances
 * with the energy detector in `vad.ts`, sends each to the session machine's
 * whisper, and turns what it hears into prompts, steers, a stop or an exit
 * through the rules in `conversationMachine.ts`. What the agent writes is read
 * aloud by `ttsPlayer.ts`, chosen by `speechSelector.ts`.
 *
 * It lives above the composer so switching sessions keeps the mode and only
 * rebinds it; the panel's mount count is what ends it when no session view is
 * left. Exiting always releases the mic, the wake lock and the audio session,
 * and cancels any speech.
 */
import { useEffect } from 'react';
import {
  isLinesSession,
  isSessionInterruptible,
  KEEP_PLANNING_MESSAGE,
  VOICE_INTERIM_TICK_SECONDS,
  voiceModelReady,
  type SessionMeta,
} from '@lines/shared';
import { onScreenFor, useStore, type ConversationReading } from '../store';
import {
  requestTtsStatus,
  send,
  sendVoiceAudio,
  startVoiceStream,
  stopVoiceStream,
  transcribeAudio,
  transcribeClip,
  type TranscribedClip,
} from '../ws';
import { createDownsampler, int16ToBase64 } from './pcmStream';
import { primeAudio } from './alerts';
import { INITIAL_STATE, phaseOf, step, type Effect, type MachineEvent, type MachineState } from './conversationMachine';
import { CHECKLIST_THROTTLE_MS, currentTurn, selectSpeech, type ChecklistMode, type SpeechLine } from './speechSelector';
import { buildTranscript, type TranscriptItem } from './transcript';
import { createTtsPlayer, type TtsPlayer } from './ttsPlayer';
import {
  dismissReply,
  matchOptions,
  pendingAsk,
  permissionReply,
  planReply,
  questionLine,
  submitReply,
  type AskQuestion,
  type ConversationAsk,
} from './conversationAsk';
import { backToChoice, kubiChoice, spokenKubi } from './kubiChoice';
import { advance, allAnswered, openIndex, spokenAnswer, voiceAnswer, type AskDraft, type DraftQuestion } from './askDraft';
import { getAskDraft, markAskSent, sendAskAnswers, setAskDraft } from './askDraftStore';
import { CONTINUE_HERE_MESSAGE, startPick } from './startSession';
import { cleanSegment, endOfTurnSilenceMs, joinSegments } from './turnEnd';
import { createVad, type Vad } from './vad';
import { openMicStream, startVoiceRecording, voiceInputSupported, type VoiceRecording } from './voiceRecorder';

/** Audio kept before speech was detected, so the first syllable is not cut. */
const PRE_ROLL_MS = 300;
/** Audio kept after the last loud buffer. */
const POST_ROLL_MS = 200;
/** The rolling capture buffer. Each utterance is cut out of it, so this only has to outlast one. */
const ROLLING_SECONDS = 90;
/**
 * The detector's pause: this much quiet closes a stretch of speech, which is
 * transcribed at once. Whether the *turn* is over is decided later, from the
 * text and a longer silence (see turnEnd.ts), so speech that resumes joins it.
 */
const PAUSE_PROBE_MS = 450;
/** A stretch of speech longer than this is cut at a quiet point and transcribed, so the end is never far behind. */
const SEGMENT_MAX_MS = 8_000;
/** Where the cut is searched: the last this-many ms of the stretch. */
const CUT_SEARCH_MS = 3_000;
/** What was spoken in the last this-many ms counts for the echo filter. */
const ECHO_WINDOW_MS = 15_000;
const TICK_MS = 250;
/** How often the voice helper is asked to stay loaded while the mode is on (its idle timeout is 5 min). */
const TTS_KEEPALIVE_MS = 60_000;
export const LINE_QUEUED = 'Queued, it goes after this turn.';
/**
 * Said the moment a spoken message is sent, so the silence before the agent's
 * first words (a median 6.8 s for Opus on a reply-only turn) does not read as
 * "did it hear me?". Prefetched, so it plays at once. A steer gets the last one.
 */
export const ACK_LINES = ['On it.', 'Okay.', 'Got it.'] as const;
export const LINE_NEEDS_APPROVAL = 'Sent to the host for approval.';

interface Utterance {
  /** Each segment's text in order; null while its transcription is out. */
  segments: (string | null)[];
  /**
   * Start (a sample index) of speech heard but not yet sent to whisper; null
   * when everything heard is sent. Only one segment is out at a time — whisper
   * runs one clip at a time anyway — so speech that arrives meanwhile is held
   * here and goes out as one clip when the previous one lands, rather than
   * queueing a clip per pause behind it.
   */
  openFrom: number | null;
  /** Where the held speech ends, once a pause has closed it; null while speech goes on. */
  openTo: number | null;
  /** Voice activity is going on now (between the detector's start and its pause). */
  speaking: boolean;
  /** Audio up to this sample is already in a segment. */
  committedTo: number;
  /** When the current pause began (ms epoch). */
  quietSince: number;
}

interface BridgeStream {
  id: string;
  device: string | undefined;
  downsample: (samples: Float32Array) => Int16Array;
  /** 16 kHz samples waiting to fill the next chunk. */
  pending: Int16Array[];
  pendingSamples: number;
}

/** Mic audio goes to the bridge in chunks of this much (100 ms): few messages, little delay. */
const STREAM_CHUNK_SAMPLES = 1_600;

interface Engine {
  sessionId: string | null;
  /** Held with this session, whichever is selected; null follows the selection. */
  pinned: string | null;
  stream: MediaStream;
  recording: VoiceRecording | null;
  vad: Vad;
  /** When the mode was entered (ms epoch). */
  enteredAt: number;
  /** What the agent is waiting on in the bound session; the panel shows it as an answer card. */
  ask: ConversationAsk | null;
  /**
   * Which question of a multi-question ask is being answered (its place in
   * `ask.questions`). The answers themselves live in the card's draft
   * (askDraftStore), which a click on the card and a spoken answer both write.
   */
  askIndex: number;
  /** Requests answered here whose resolution has not come back yet. */
  answered: Set<string>;
  /**
   * The bridge's speech pipeline is doing the listening (Silero, Parakeet,
   * Smart Turn): the mic streams to it and its events drive the turn. Null: the
   * browser's own path below (loudness detector, `transcribe`), which is also
   * the fallback when the stream fails.
   */
  bridgeStream: BridgeStream | null;
  /** The bridge has reported speech that has not ended in an utterance or a discard yet. */
  bridgeHearing: boolean;
  /** How many acknowledgements were said, to rotate through {@link ACK_LINES}. */
  acks: number;
  /** When the voice helper was last told to stay loaded. */
  lastWarmAt: number;
  /** Language whisper detected under `auto`; null until the first utterance. */
  language: string | null;
  /** Total ms fed to the detector, to map its timeline onto sample indices. */
  vadClockMs: number;
  player: TtsPlayer;
  machine: MachineState;
  spoken: Set<string>;
  /** What each line said this conversation reads on screen, by its text: marked there while it plays. */
  readingOf: Map<string, ConversationReading>;
  /** The newest checklist line waiting for its throttle window. */
  pendingChecklist: SpeechLine | null;
  lastChecklistAt: number;
  /** Lines held back while the user is talking ("never over your voice"). */
  deferred: string[];
  recent: { text: string; at: number }[];
  lastLine: string | null;
  /**
   * What the user is saying, held open across pauses until the turn ends.
   * Each stretch of speech becomes a segment, transcribed as soon as it ends.
   */
  utterance: Utterance | null;
  lastInterimAt: number;
  interimBusy: boolean;
  /** A spoken prompt just sent: did it queue? Read off the next session upserts. */
  sendCheck: { queued: number; at: number } | null;
  lastTranscripts: unknown;
  lastMeta: SessionMeta | undefined;
  wakeLock: { release: () => Promise<void> } | null;
  timer: ReturnType<typeof setInterval>;
  unsubscribe: () => void;
  ui: {
    caption: string;
    source: 'user' | 'agent' | null;
    error: string | null;
    browserVoice: boolean;
    reading: ConversationReading | null;
  };
  /** Bumped on exit, so late async work lands nowhere. */
  generation: number;
}

let engine: Engine | null = null;
let generation = 0;

function deviceFor(sessionId: string | null): string | undefined {
  const s = useStore.getState();
  return (sessionId ? s.sessionMachine[sessionId] : undefined) ?? s.primaryDeviceId ?? undefined;
}

/**
 * The language the conversation is in: the dictation setting, or — under
 * `auto` — what whisper detected in the first utterance. Locking it spares
 * every later clip whisper's detection pass, which doubles its encoder time.
 */
function spokenLanguage(): string {
  const { voiceLanguage } = useStore.getState();
  return voiceLanguage === 'auto' ? (engine?.language ?? 'auto') : voiceLanguage;
}

function isEnglish(): boolean {
  const lang = spokenLanguage();
  return useStore.getState().voiceTranslate || lang === 'en' || lang === 'auto';
}

function bridgeVoiceReady(sessionId: string | null): boolean {
  const device = deviceFor(sessionId);
  const status = useStore.getState().ttsStatus[device ?? ''];
  return Boolean(status?.ready) && isEnglish();
}

function publishUi(e: Engine): void {
  // An effect may have ended the mode (exit): nothing to show for it any more.
  if (engine !== e) return;
  const muted = e.machine.muted;
  const prev = useStore.getState().conversation;
  const next = {
    sessionId: e.sessionId,
    since: e.enteredAt,
    phase: phaseOf(e.machine),
    caption: e.ui.caption,
    source: e.ui.source,
    muted,
    browserVoice: e.ui.browserVoice,
    error: e.ui.error,
    reading: e.ui.reading,
    ask: e.ask,
    askIndex: e.askIndex,
    canAnswer: canAnswer(e.sessionId),
  };
  if (
    prev &&
    prev.sessionId === next.sessionId &&
    prev.since === next.since &&
    prev.phase === next.phase &&
    prev.caption === next.caption &&
    prev.source === next.source &&
    prev.muted === next.muted &&
    prev.browserVoice === next.browserVoice &&
    prev.error === next.error &&
    prev.reading === next.reading &&
    prev.ask === next.ask &&
    prev.askIndex === next.askIndex &&
    prev.canAnswer === next.canAnswer
  ) {
    return;
  }
  useStore.getState().setConversation(next);
}

function dispatch(e: Engine, event: MachineEvent): void {
  const { state, effects } = step(e.machine, event);
  e.machine = state;
  for (const effect of effects) run(e, effect);
  publishUi(e);
}

function sayLine(e: Engine, text: string): void {
  e.lastLine = text;
  e.recent.push({ text, at: Date.now() });
  e.ui.browserVoice = !bridgeVoiceReady(e.sessionId);
  e.player.say(text);
}

function run(e: Engine, effect: Effect): void {
  switch (effect.type) {
    case 'pausePlayback':
      e.player.pause();
      return;
    case 'resumePlayback':
      e.player.resume();
      return;
    case 'flushPlayback':
      e.player.flush();
      e.deferred = [];
      // The user spoke over it: a step still waiting to be read is stale, and the
      // window a line that was cut off opened must not hold back the next step.
      dropPendingChecklist(e);
      e.lastChecklistAt = 0;
      return;
    case 'say':
      sayLine(e, effect.text);
      return;
    case 'repeat':
      if (e.lastLine) sayLine(e, e.lastLine);
      return;
    case 'interrupt':
      if (e.sessionId) send({ type: 'interrupt', sessionId: e.sessionId });
      return;
    case 'exit':
      exitConversation();
      return;
    case 'send': {
      if (!e.sessionId) return;
      // The agent is waiting on an answer: what was said answers it.
      if (e.ask && canAnswer(e.sessionId) && answerAskBySpeech(e, effect.text)) return;
      const meta = useStore.getState().sessions[e.sessionId];
      e.ui.caption = effect.text;
      e.ui.source = 'user';
      e.sendCheck = { queued: meta?.queued?.length ?? 0, at: Date.now() };
      send({
        type: 'prompt',
        sessionId: e.sessionId,
        text: effect.text,
        attachments: [],
        voice: true,
        ...(isLinesSession(meta) ? { onScreen: onScreenFor(e.sessionId) } : {}),
      });
      acknowledge(e);
      return;
    }
  }
}

type Turn = { turnKey: string; items: TranscriptItem[]; meta: SessionMeta };

/** The last turn built, by the events and meta it was built from: speech and the ask read the same one. */
let turnCache: { events: unknown; meta: unknown; turn: Turn | null } | null = null;

/** The session's current turn, built from its newest `user` event on. */
function turnOf(sessionId: string): Turn | null {
  const s = useStore.getState();
  const events = s.transcripts[sessionId];
  const meta = s.sessions[sessionId];
  if (turnCache && turnCache.events === events && turnCache.meta === meta) return turnCache.turn;
  let turn: Turn | null = null;
  if (events?.length && meta) {
    let start = events.length - 1;
    while (start > 0 && events[start].kind !== 'user') start--;
    const { items } = buildTranscript(events.slice(start));
    const current = currentTurn(items);
    turn = current ? { ...current, meta } : null;
  }
  turnCache = { events, meta, turn };
  return turn;
}

/** May this user answer the agent's requests here? A guest needs the approve capability. */
function canAnswer(sessionId: string | null): boolean {
  if (!sessionId) return false;
  const s = useStore.getState();
  const deviceId = s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '';
  const access = s.machines[deviceId]?.view.access ?? s.access;
  return !access || access.caps.approvePermissions;
}

/** Follow what the agent is waiting on; a new request starts its answers afresh. */
function trackAsk(e: Engine): void {
  const turn = e.sessionId ? turnOf(e.sessionId) : null;
  const next = turn ? pendingAsk(turn.items, e.answered) : null;
  if (next?.requestId === e.ask?.requestId) return;
  e.ask = next;
  e.askIndex = 0;
}

/** Answer the ask on the bridge and put it away; its resolution comes back as a transcript event. */
function respondTo(
  e: Engine,
  ask: ConversationAsk,
  allow: boolean,
  extra: { denyMessage?: string; updatedInput?: Record<string, unknown>; answers?: Record<string, string>; startWith?: { workflowId: string | null } } = {},
): void {
  if (!e.sessionId) return;
  send({ type: 'permissionResponse', sessionId: e.sessionId, requestId: ask.requestId, allow, ...extra });
  e.answered.add(ask.requestId);
  e.ask = null;
  e.askIndex = 0;
  publishUi(e);
}

/** The question ask's draft, as the transcript card holds it (one per raw question). */
function draftOf(ask: Extract<ConversationAsk, { kind: 'question' }>): { draft: AskDraft; count: number } {
  const count = Array.isArray(ask.input.questions) ? ask.input.questions.length : 0;
  return { draft: getAskDraft(ask.requestId, count), count };
}

/** The question being answered: the card open on screen (by hand or as the next one). */
function currentQuestion(ask: Extract<ConversationAsk, { kind: 'question' }>, draft: AskDraft): AskQuestion | undefined {
  const at = openIndex(draft);
  return ask.questions.find((q) => q.index === at) ?? ask.questions.find((q) => q.index >= (at ?? 0));
}

/** The ask's questions in the draft's shape, for the payload. */
function draftQuestions(ask: Extract<ConversationAsk, { kind: 'question' }>): DraftQuestion[] {
  const raw = Array.isArray(ask.input.questions) ? (ask.input.questions as Partial<DraftQuestion>[]) : [];
  return raw.map((q) => ({ question: typeof q?.question === 'string' ? q.question : '', options: [] }));
}

/**
 * One question of the ask answered by voice, into the card's draft: the card
 * folds it and opens the next, and the last one sends them all. `say` is spoken.
 */
function answerQuestion(e: Engine, labels: string[] | null, text: string, say: string): void {
  const ask = e.ask;
  if (ask?.kind !== 'question' || !e.sessionId) return;
  const { draft } = draftOf(ask);
  const q = currentQuestion(ask, draft);
  if (!q || draft.sent || !(labels?.length || text.trim())) return;
  const { draft: next, ready } = advance(voiceAnswer(draft, q.index, labels, text), q.index);
  setAskDraft(ask.requestId, next);
  if (ready) {
    sendAnswers(e, ask, next, say);
    return;
  }
  const following = currentQuestion(ask, next);
  e.askIndex = following ? ask.questions.indexOf(following) : e.askIndex;
  // Hands-free, the next question is read out.
  sayLine(e, following ? `${say} ${questionLine(following)}` : say);
  publishUi(e);
}

/**
 * Send the card's answers from here; the card shows them in the decision log,
 * "by voice". `say` is spoken once they are out: offline they stay on the card.
 */
function sendAnswers(e: Engine, ask: Extract<ConversationAsk, { kind: 'question' }>, draft: AskDraft, say: string): void {
  if (!e.sessionId) return;
  if (sendAskAnswers(e.sessionId, ask.requestId, ask.input, draftQuestions(ask), draft, 'voice')) {
    e.answered.add(ask.requestId);
    e.ask = null;
    e.askIndex = 0;
    publishUi(e);
    sayLine(e, say);
  }
}

/**
 * What was said, as the answer to the pending ask. False when it is not an
 * answer — feedback on a plan — and should go out as a prompt (the bridge
 * turns that into "keep planning" with those words).
 */
function answerAskBySpeech(e: Engine, text: string): boolean {
  const ask = e.ask;
  if (!ask) return false;
  e.ui.caption = text;
  e.ui.source = 'user';
  switch (ask.kind) {
    case 'question': {
      const { draft, count } = draftOf(ask);
      // Answered on the card already: its resolution is on the way.
      if (draft.sent) return true;
      // "Design it in Kubi first?" reads its own answers: "skip" is one of its options.
      const choice = count === 1 ? kubiChoice(ask.questions) : null;
      const spoken = choice && spokenKubi(choice, draft, text);
      if (spoken) {
        sendAnswers(e, ask, spoken.draft, spoken.say);
        return true;
      }
      if (dismissReply(text)) {
        // Not left showing a pick that never went out.
        if (choice) setAskDraft(ask.requestId, backToChoice(draft));
        markAskSent(ask.requestId, count, 'voice');
        respondTo(e, ask, false);
        sayLine(e, 'Okay, skipped.');
        return true;
      }
      // "Send" / "done": the answers given so far, when every question has one.
      if (submitReply(text) && allAnswered(draft)) {
        sendAnswers(e, ask, draft, 'Sent.');
        return true;
      }
      const q = currentQuestion(ask, draft);
      const labels = q ? matchOptions(text, q) : null;
      // No clear pick: the words themselves are the answer, as "Other" would be.
      answerQuestion(e, labels, text, labels ? spokenAnswer(labels) : 'Got it.');
      return true;
    }
    case 'permission': {
      const reply = permissionReply(text);
      if (reply === 'allow') {
        // What the card shows as selected is what a "yes" starts.
        const workflowId = ask.offer ? startPick(ask.requestId) : undefined;
        respondTo(e, ask, true, workflowId !== undefined ? { startWith: { workflowId } } : {});
        sayLine(e, 'Okay.');
      } else if (reply === 'deny') {
        // The coordinator has no "here" to do it in: a no is only a no.
        const here = ask.offer && !isLinesSession(useStore.getState().sessions[e.sessionId!]);
        respondTo(e, ask, false, here ? { denyMessage: CONTINUE_HERE_MESSAGE } : {});
        sayLine(e, here ? "Okay, I'll do it here." : "Okay, I won't.");
      } else {
        // Anything else is a reason: the agent gets it as why the call was refused.
        respondTo(e, ask, false, { denyMessage: text });
        sayLine(e, "Okay, I'll pass that on.");
      }
      return true;
    }
    case 'plan': {
      const reply = planReply(text);
      if (reply === 'approve') {
        respondTo(e, ask, true);
        sayLine(e, 'Approved.');
        return true;
      }
      if (reply === 'keep-planning') {
        respondTo(e, ask, false, { denyMessage: KEEP_PLANNING_MESSAGE });
        sayLine(e, 'Okay. What should change?');
        return true;
      }
      return false;
    }
  }
}

/**
 * "On it." right as a spoken message goes out. Not a line to repeat, and not a
 * caption — what the user said stays on screen — but heard, so the echo filter
 * must know it.
 */
function acknowledge(e: Engine): void {
  if (!useStore.getState().conversationSettings.acknowledge) return;
  const text = e.machine.turnRunning ? ACK_LINES[ACK_LINES.length - 1] : ACK_LINES[e.acks++ % (ACK_LINES.length - 1)];
  e.recent.push({ text, at: Date.now() });
  e.player.sayNow(text);
}

/** Every line selectable for the session right now. */
function linesFor(sessionId: string, checklist: ChecklistMode): SpeechLine[] {
  const turn = turnOf(sessionId);
  if (!turn) return [];
  const { meta } = turn;
  return selectSpeech({
    items: turn.items,
    turnKey: turn.turnKey,
    live: isSessionInterruptible(meta.status),
    checklist,
    parked: meta.status === 'waiting-approval',
  });
}

/** Mark what is already on screen as said, so entering (or rebinding) says nothing old. */
function markAllSpoken(e: Engine): void {
  if (!e.sessionId) return;
  for (const line of linesFor(e.sessionId, 'all')) e.spoken.add(line.key);
}

function canSpeakNow(e: Engine): boolean {
  return !e.machine.hearing && e.machine.confirmUntil === null;
}

/** Forget the checklist line waiting for its window, so it is never read late. */
function dropPendingChecklist(e: Engine): void {
  if (!e.pendingChecklist) return;
  e.spoken.add(e.pendingChecklist.key);
  e.pendingChecklist = null;
}

/** Lines remembered for the read-aloud mark; the oldest go past this (a long conversation). */
const READING_KEEP = 200;

/** Remember what `line` reads on screen, so the transcript can mark it while it plays. */
function noteReading(e: Engine, line: SpeechLine): void {
  const reading = line.piece
    ? { piece: line.piece }
    : line.step
      ? { step: line.step, ...(line.tool ? { tool: line.tool } : {}) }
      : null;
  if (!reading) return;
  e.readingOf.delete(line.text);
  e.readingOf.set(line.text, reading);
  if (e.readingOf.size > READING_KEEP) e.readingOf.delete(e.readingOf.keys().next().value!);
}

/** New lines from the transcript: said now, held while the user talks, or throttled. */
function speakNew(e: Engine): void {
  if (!e.sessionId) return;
  const settings = useStore.getState().conversationSettings;
  for (const line of linesFor(e.sessionId, settings.checklistMode)) {
    if (e.spoken.has(line.key)) continue;
    noteReading(e, line);
    if (line.kind === 'checklist') {
      // Latest wins: a newer step replaces one still waiting.
      if (e.pendingChecklist && e.pendingChecklist.key !== line.key) e.spoken.add(e.pendingChecklist.key);
      if (e.pendingChecklist?.key !== line.key) e.player.prefetch([line.text], { transient: true });
      e.pendingChecklist = line;
      continue;
    }
    e.spoken.add(line.key);
    e.ui.caption = line.text;
    e.ui.source = 'agent';
    // The agent's own words overtake its progress: a step still waiting to be
    // read would come after them, out of order (it was heard after the answer).
    dropPendingChecklist(e);
    if (canSpeakNow(e)) sayLine(e, line.text);
    else e.deferred.push(line.text);
  }
  // A step that may be said now is said now, not on the next tick.
  trySpeakChecklist(e, Date.now());
  publishUi(e);
}

/**
 * The newest checklist line, if its window is open and nothing else is being
 * said or heard. Its audio was asked for when the step appeared, so it usually
 * plays at once.
 */
function trySpeakChecklist(e: Engine, now: number): void {
  // Progress is news only while the turn runs: once it is over, a step still waiting is stale.
  if (!e.machine.turnRunning) dropPendingChecklist(e);
  const pending = e.pendingChecklist;
  if (
    !pending ||
    !canSpeakNow(e) ||
    e.player.speaking() ||
    e.machine.transcribing !== 0 ||
    now - e.lastChecklistAt < CHECKLIST_THROTTLE_MS
  ) {
    return;
  }
  e.pendingChecklist = null;
  e.spoken.add(pending.key);
  e.lastChecklistAt = now;
  e.ui.caption = pending.text;
  e.ui.source = 'agent';
  e.lastLine = pending.text;
  e.recent.push({ text: pending.text, at: now });
  e.ui.browserVoice = !bridgeVoiceReady(e.sessionId);
  e.player.sayNow(pending.text, { caption: true });
}

function onStoreChange(e: Engine): void {
  const s = useStore.getState();
  // Follow the selected session, unless held with one: the mode stays on and rebinds.
  const selected = e.pinned ?? s.selectedSessionId ?? null;
  if (selected !== e.sessionId) {
    e.player.flush();
    e.deferred = [];
    e.pendingChecklist = null;
    e.sendCheck = null;
    e.sessionId = selected;
    e.lastMeta = selected ? s.sessions[selected] : undefined;
    e.lastTranscripts = selected ? s.transcripts[selected] : undefined;
    e.ui.caption = '';
    e.ui.source = null;
    e.ui.reading = null;
    e.ask = null;
    e.answered = new Set();
    trackAsk(e);
    markAllSpoken(e);
    dispatch(e, { type: 'turn', running: Boolean(e.lastMeta && isSessionInterruptible(e.lastMeta.status)) });
    // Speech is heard on the session's own machine: a session elsewhere moves the stream.
    if (e.bridgeStream && e.bridgeStream.device !== deviceFor(selected)) {
      stopBridgeStream(e);
      startBridgeStream(e);
    } else if (!e.bridgeStream) startBridgeStream(e);
    return;
  }
  if (!e.sessionId) return;
  const meta = s.sessions[e.sessionId];
  const transcripts = s.transcripts[e.sessionId];
  if (meta === e.lastMeta && transcripts === e.lastTranscripts) return;
  const metaChanged = meta !== e.lastMeta;
  e.lastMeta = meta;
  e.lastTranscripts = transcripts;
  if (metaChanged && meta) {
    const running = isSessionInterruptible(meta.status);
    if (running !== e.machine.turnRunning) dispatch(e, { type: 'turn', running });
    if (e.sendCheck) {
      if ((meta.queued?.length ?? 0) > e.sendCheck.queued) {
        e.sendCheck = null;
        sayLine(e, meta.queuePaused && s.access?.caps?.promptNeedsApproval ? LINE_NEEDS_APPROVAL : LINE_QUEUED);
      } else if (Date.now() - e.sendCheck.at > 5000) {
        e.sendCheck = null;
      }
    }
  }
  trackAsk(e);
  speakNew(e);
}

function onTick(e: Engine): void {
  const now = Date.now();
  // The acknowledgements, ready before they are needed (a no-op once they are).
  if (useStore.getState().conversationSettings.acknowledge && bridgeVoiceReady(e.sessionId)) e.player.prefetch(ACK_LINES);
  dispatch(e, { type: 'tick', now });
  e.recent = e.recent.filter((r) => now - r.at < ECHO_WINDOW_MS);
  if (canSpeakNow(e) && e.deferred.length) {
    for (const text of e.deferred.splice(0)) sayLine(e, text);
  }
  // Checklist: at most one line per window, never over the user or an answer.
  trySpeakChecklist(e, now);
  // Keep the voice helper loaded while the mode is on: a quiet spell longer than
  // its idle timeout would otherwise make the next line wait for a cold start.
  if (now - e.lastWarmAt > TTS_KEEPALIVE_MS) {
    e.lastWarmAt = now;
    requestTtsStatus(deviceFor(e.sessionId), true);
  }
  maybeInterim(e, now);
  const rec = e.recording;
  const u = e.utterance;
  if (rec && u) {
    const pending = u.segments.includes(null);
    // A long stretch with no pause: cut it where it is quietest, so the text keeps up.
    if (
      u.speaking &&
      u.openFrom !== null &&
      !pending &&
      rec.capturedSamples() - u.openFrom > (SEGMENT_MAX_MS / 1000) * rec.sampleRate
    ) {
      const end = rec.capturedSamples();
      const cut = rec.quietestCut(end - (CUT_SEARCH_MS / 1000) * rec.sampleRate, end);
      commitSegment(e, u, u.openFrom, cut);
      u.openFrom = cut;
    }
    // Speech held while the last clip was out goes now.
    flushHeld(e, u);
    // In a pause, with every piece transcribed: is the turn over?
    if (!u.speaking && u.openFrom === null && !u.segments.includes(null)) {
      const text = joinSegments(u.segments as string[]);
      const pauseMs = useStore.getState().conversationSettings.pauseSeconds * 1000;
      // Nothing but noise: let it go at once, so paused speech resumes.
      if (!text || now - u.quietSince >= endOfTurnSilenceMs(text, pauseMs)) finishUtterance(e, text);
    }
  }
  publishUi(e);
}

/** The live caption: the open utterance previewed every 1.5 s, skipped when whisper is busy. */
function maybeInterim(e: Engine, now: number): void {
  const rec = e.recording;
  const u = e.utterance;
  if (!rec || !u || !u.speaking || u.openFrom === null || e.interimBusy) return;
  if (now - e.lastInterimAt < VOICE_INTERIM_TICK_SECONDS * 1000) return;
  e.lastInterimAt = now;
  e.interimBusy = true;
  const gen = e.generation;
  const from = u.openFrom;
  void rec
    .snapshot(from)
    .then((audio) => (audio ? transcribeAudio(audio, voiceOptions(true), deviceFor(e.sessionId)) : ''))
    .then((text) => {
      if (engine !== e || e.generation !== gen || e.utterance !== u || u.openFrom !== from) return;
      const preview = cleanSegment(text);
      if (!preview) return;
      e.ui.caption = joinSegments([...u.segments.map((t) => t ?? ''), preview]);
      e.ui.source = 'user';
      publishUi(e);
    })
    .catch(() => {})
    .finally(() => {
      e.interimBusy = false;
    });
}

function voiceOptions(interim: boolean) {
  return {
    language: spokenLanguage(),
    translate: useStore.getState().voiceTranslate,
    // Conversation clips are short: whisper's quick path (see server/src/transcribe.ts).
    fast: true,
    ...(interim ? { interim: true } : {}),
  };
}

/** Send speech held during the previous clip, once that clip is back and a pause has closed it. */
function flushHeld(e: Engine, u: Utterance): void {
  if (u.openFrom === null || u.openTo === null || u.segments.includes(null)) return;
  commitSegment(e, u, u.openFrom, u.openTo);
  u.openFrom = null;
  u.openTo = null;
}

/** Transcribe `[from, to)` as the utterance's next segment (a final: it queues behind others). */
function commitSegment(e: Engine, u: Utterance, from: number, to: number): void {
  const rec = e.recording;
  if (!rec || to <= from) return;
  const index = u.segments.push(null) - 1;
  u.committedTo = to;
  const gen = e.generation;
  void rec
    .snapshot(from, to)
    .then((audio) => (audio ? transcribeClip(audio, voiceOptions(false), deviceFor(e.sessionId)) : { text: '' }))
    .then(({ text, language }: TranscribedClip) => {
      if (engine !== e || e.generation !== gen) return;
      u.segments[index] = cleanSegment(text);
      if (language && !e.language && useStore.getState().voiceLanguage === 'auto') e.language = language;
      if (e.utterance === u) {
        e.ui.caption = joinSegments(u.segments.map((t) => t ?? ''));
        e.ui.source = 'user';
        publishUi(e);
      }
    })
    .catch((err: unknown) => {
      if (engine !== e || e.generation !== gen) return;
      u.segments[index] = '';
      if (err instanceof Error) e.ui.error = err.message;
    });
}

/** The turn is over: hand the whole utterance to the turn-taking rules. */
function finishUtterance(e: Engine, text: string): void {
  e.utterance = null;
  dispatch(e, { type: 'vadEnd' });
  const meta = e.sessionId ? useStore.getState().sessions[e.sessionId] : undefined;
  dispatch(e, {
    type: 'transcript',
    text,
    now: Date.now(),
    english: isEnglish(),
    recentSpoken: e.recent.map((r) => r.text),
    interruptible: Boolean(meta && isSessionInterruptible(meta.status)),
  });
}

function onBuffer(e: Engine, rms: number, durationMs: number, endSample: number): void {
  // The bridge listens instead: its detector, not this one, ends the turn.
  if (e.machine.muted || e.bridgeStream) return;
  const rec = e.recording;
  if (!rec) return;
  const event = e.vad.push(rms, durationMs);
  e.vadClockMs += durationMs;
  if (!event) return;
  // The detector's clock is the sum of buffer durations: the samples captured
  // before this buffer's end, so `endSample` anchors it to the recording.
  const offset = endSample - Math.round((e.vadClockMs / 1000) * rec.sampleRate);
  const toSample = (ms: number) => offset + Math.round((ms / 1000) * rec.sampleRate);
  const preRoll = (PRE_ROLL_MS / 1000) * rec.sampleRate;
  if (event.type === 'start') {
    let u = e.utterance;
    if (!u) {
      u = { segments: [], openFrom: null, openTo: null, speaking: false, committedTo: 0, quietSince: 0 };
      e.utterance = u;
      e.ui.error = null;
      // A new utterance: the dock shows what this one captures, not the last one.
      e.ui.caption = '';
      e.ui.source = 'user';
      dispatch(e, { type: 'vadStart' });
    }
    // Speech again within the turn: same utterance. Held speech just grows.
    u.speaking = true;
    u.openTo = null;
    if (u.openFrom === null) u.openFrom = Math.max(u.committedTo, toSample(event.startMs) - preRoll);
    e.lastInterimAt = Date.now();
    return;
  }
  const u = e.utterance;
  if (!u) return;
  u.speaking = false;
  u.quietSince = Date.now() - PAUSE_PROBE_MS;
  if (event.type === 'cancel') {
    // A click or a cough. Alone, it was nothing; inside a turn, the turn goes on
    // (its audio rides along with whatever is held; whisper drops noise).
    if (u.segments.length === 0) {
      e.utterance = null;
      dispatch(e, { type: 'vadCancel' });
    } else if (u.openFrom !== null) {
      u.openTo = rec.capturedSamples();
      flushHeld(e, u);
    }
    return;
  }
  if (u.openFrom !== null) {
    u.openTo = toSample(event.endMs) + (POST_ROLL_MS / 1000) * rec.sampleRate;
    flushHeld(e, u);
  }
}

/** The session's machine can run the local speech pipeline. */
function voicePipelineReady(sessionId: string | null): boolean {
  const device = deviceFor(sessionId);
  return Boolean(useStore.getState().voiceStatus[device ?? '']?.ready);
}

/** Open a speech stream on the session's machine, when it can run the pipeline. */
function startBridgeStream(e: Engine): void {
  const rec = e.recording;
  if (!rec || e.bridgeStream || e.machine.muted || !voicePipelineReady(e.sessionId)) return;
  const device = deviceFor(e.sessionId);
  const id = `vs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const { voiceLanguage, voiceTranslate, conversationSettings } = useStore.getState();
  const ok = startVoiceStream(
    device,
    {
      streamId: id,
      // `auto` stays `auto`: the bridge remembers what this user speaks and checks each turn.
      language: voiceLanguage,
      translate: voiceTranslate,
      pauseMs: Math.round(conversationSettings.pauseSeconds * 1000),
    },
    (event) => {
      if (engine === e && e.bridgeStream?.id === id) onBridgeEvent(e, event);
    },
  );
  if (!ok) return;
  e.bridgeStream = { id, device, downsample: createDownsampler(rec.sampleRate), pending: [], pendingSamples: 0 };
}

function stopBridgeStream(e: Engine): void {
  const b = e.bridgeStream;
  if (!b) return;
  e.bridgeStream = null;
  stopVoiceStream(b.device, b.id);
  if (e.bridgeHearing) {
    e.bridgeHearing = false;
    dispatch(e, { type: 'vadCancel' });
  }
}

/** Captured mic samples, downsampled to 16 kHz and sent in 100 ms chunks. */
function onSamples(e: Engine, samples: Float32Array): void {
  const b = e.bridgeStream;
  if (!b || e.machine.muted) return;
  const out = b.downsample(samples);
  if (out.length === 0) return;
  b.pending.push(out);
  b.pendingSamples += out.length;
  if (b.pendingSamples < STREAM_CHUNK_SAMPLES) return;
  const chunk = new Int16Array(b.pendingSamples);
  let at = 0;
  for (const part of b.pending) {
    chunk.set(part, at);
    at += part.length;
  }
  b.pending = [];
  b.pendingSamples = 0;
  sendVoiceAudio(b.device, b.id, int16ToBase64(chunk));
}

/** What the bridge heard, into the same turn-taking rules the browser's own path feeds. */
function onBridgeEvent(e: Engine, ev: { event: string; text?: string; language?: string; message?: string }): void {
  switch (ev.event) {
    case 'speech':
      if (e.bridgeHearing) return;
      e.bridgeHearing = true;
      e.ui.error = null;
      // A new utterance: the dock shows what this one captures, not the last one.
      e.ui.caption = '';
      e.ui.source = 'user';
      dispatch(e, { type: 'vadStart' });
      return;
    case 'partial':
      if (!ev.text) return;
      e.ui.caption = ev.text;
      e.ui.source = 'user';
      publishUi(e);
      return;
    case 'utterance':
      e.bridgeHearing = false;
      // The bridge may move to another language mid-conversation (English that stopped reading as English).
      if (ev.language && useStore.getState().voiceLanguage === 'auto') e.language = ev.language;
      finishUtterance(e, ev.text ?? '');
      return;
    case 'discard':
      e.bridgeHearing = false;
      dispatch(e, { type: 'vadCancel' });
      return;
    case 'error':
      // The bridge cannot listen after all: the browser's own path takes over.
      console.warn('[conversation] local speech stream failed:', ev.message);
      e.bridgeStream = null;
      if (e.bridgeHearing) {
        e.bridgeHearing = false;
        dispatch(e, { type: 'vadCancel' });
      }
      return;
  }
}

async function takeWakeLock(): Promise<Engine['wakeLock']> {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Engine['wakeLock']> } })
      .wakeLock;
    return (await wl?.request('screen')) ?? null;
  } catch {
    return null;
  }
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

function onVisibility(): void {
  const e = engine;
  // The wake lock is dropped whenever the page is hidden; take it again on return.
  if (e && document.visibilityState === 'visible') {
    void e.wakeLock?.release().catch(() => {});
    e.wakeLock = null;
    void takeWakeLock().then((wl) => {
      if (engine === e) e.wakeLock = wl;
      else void wl?.release();
    });
  }
}

/** Conversation mode can run here at all (secure page with a mic API). */
export function conversationSupported(): boolean {
  return voiceInputSupported();
}

/**
 * Turn the mode on. Call straight from the button's click: the mic prompt, the
 * audio unlock and the wake lock all need that user gesture. With `pinned` it is held
 * with that session (the coordinator, in its panel) instead of following the selection.
 */
export function enterConversation(pinned: string | null = null): void {
  if (engine) return;
  const s = useStore.getState();
  const sessionId = pinned ?? s.selectedSessionId ?? null;
  // All inside the gesture: the mic, the audio unlock, the player's context.
  const streamPromise = openMicStream();
  primeAudio();
  const audioSession = (navigator as AudioSessionNavigator).audioSession;
  if (audioSession) audioSession.type = 'play-and-record';
  const wakePromise = takeWakeLock();
  requestTtsStatus(deviceFor(sessionId), true);
  const gen = ++generation;

  const e: Engine = {
    sessionId,
    pinned,
    stream: null as unknown as MediaStream,
    recording: null,
    vad: createVad({ hangoverMs: PAUSE_PROBE_MS }),
    vadClockMs: 0,
    enteredAt: Date.now(),
    bridgeStream: null,
    bridgeHearing: false,
    acks: 0,
    lastWarmAt: Date.now(),
    ask: null,
    askIndex: 0,
    answered: new Set(),
    language: null,
    player: createTtsPlayer({
      deviceId: () => deviceFor(engine?.sessionId ?? sessionId),
      useBridge: () => bridgeVoiceReady(engine?.sessionId ?? sessionId),
      voice: () => useStore.getState().conversationSettings.voice,
      speed: () => useStore.getState().conversationSettings.speed,
      lang: () => {
        const lang = spokenLanguage();
        return lang === 'auto' ? navigator.language : lang;
      },
      onChange: (speaking, text) => {
        const cur = engine;
        if (!cur) return;
        if (text) {
          cur.ui.caption = text;
          cur.ui.source = 'agent';
        }
        // The transcript marks what is being read: the reply text or checklist step this line came from.
        cur.ui.reading = speaking && text ? (cur.readingOf.get(text) ?? null) : speaking ? cur.ui.reading : null;
        if (speaking !== cur.machine.speaking) dispatch(cur, { type: 'speaking', speaking });
        else publishUi(cur);
      },
    }),
    machine: INITIAL_STATE,
    spoken: new Set(),
    readingOf: new Map(),
    pendingChecklist: null,
    lastChecklistAt: 0,
    deferred: [],
    recent: [],
    lastLine: null,
    utterance: null,
    lastInterimAt: 0,
    interimBusy: false,
    sendCheck: null,
    lastTranscripts: sessionId ? s.transcripts[sessionId] : undefined,
    lastMeta: sessionId ? s.sessions[sessionId] : undefined,
    wakeLock: null,
    timer: setInterval(() => engine && onTick(engine), TICK_MS),
    unsubscribe: () => {},
    ui: { caption: '', source: null, error: null, browserVoice: false, reading: null },
    generation: gen,
  };
  engine = e;
  trackAsk(e);
  markAllSpoken(e);
  e.machine = { ...e.machine, turnRunning: Boolean(e.lastMeta && isSessionInterruptible(e.lastMeta.status)) };
  e.unsubscribe = useStore.subscribe(() => {
    if (engine === e) onStoreChange(e);
  });
  document.addEventListener('visibilitychange', onVisibility);
  publishUi(e);

  void wakePromise.then((wl) => {
    if (engine === e) e.wakeLock = wl;
    else void wl?.release();
  });
  void streamPromise
    .then(async (stream) => {
      if (engine !== e) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      e.stream = stream;
      const recording = await startVoiceRecording({
        stream,
        rollingSeconds: ROLLING_SECONDS,
        onLimit: () => {},
        onBuffer: (rms, ms, end) => {
          if (engine === e) onBuffer(e, rms, ms, end);
        },
        onSamples: (samples) => {
          if (engine === e) onSamples(e, samples);
        },
      });
      if (engine !== e) {
        recording.cancel();
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      e.recording = recording;
      startBridgeStream(e);
    })
    .catch((err: unknown) => {
      if (engine !== e) return;
      const name = err instanceof DOMException ? err.name : '';
      e.ui.error =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone access was refused.'
          : name === 'NotFoundError'
            ? 'No microphone was found.'
            : 'Could not start the microphone.';
      publishUi(e);
    });
}

/** Turn the mode off: mic, wake lock, audio session and any speech are all released. */
export function exitConversation(): void {
  const e = engine;
  if (!e) return;
  engine = null;
  e.generation = -1;
  clearInterval(e.timer);
  e.unsubscribe();
  document.removeEventListener('visibilitychange', onVisibility);
  const b = e.bridgeStream;
  e.bridgeStream = null;
  if (b) stopVoiceStream(b.device, b.id);
  e.recording?.cancel();
  for (const t of e.stream?.getTracks?.() ?? []) t.stop();
  e.player.dispose();
  void e.wakeLock?.release().catch(() => {});
  const audioSession = (navigator as AudioSessionNavigator).audioSession;
  if (audioSession) audioSession.type = 'auto';
  useStore.getState().setConversation(null);
}

export function setConversationMuted(muted: boolean): void {
  const e = engine;
  if (!e) return;
  if (muted) e.vad.reset();
  e.utterance = null;
  // Muted, nothing is heard: the bridge's stream (and anything half-said on it) goes.
  if (muted) stopBridgeStream(e);
  dispatch(e, { type: 'mute', muted });
  if (!muted) startBridgeStream(e);
}

/** The Stop agent button: immediate, no confirmation (unlike a spoken "stop"). */
export function stopAgentNow(): void {
  const e = engine;
  if (!e?.sessionId) return;
  send({ type: 'interrupt', sessionId: e.sessionId });
  // Stopping the agent ends the conversation too, as the spoken "stop" does.
  exitConversation();
}

/** The stop dialog's Yes / Keep going buttons. */
export function answerStopDialog(yes: boolean): void {
  if (engine) dispatch(engine, { type: 'confirm', yes });
}

/** Loudness for the orb: the user's voice while they talk, else the agent's. */
export function conversationLevel(): { level: number; source: 'user' | 'agent' | null } {
  const e = engine;
  if (!e) return { level: 0, source: null };
  if (e.player.speaking() && !e.machine.hearing) return { level: e.player.level(), source: 'agent' };
  const mic = e.recording?.level() ?? 0;
  return { level: e.machine.muted ? 0 : Math.min(1, Math.sqrt(mic) * 1.8), source: 'user' };
}

/** Why conversation mode cannot start for this session, or null. Mirrors the mic's own checks. */
export function useConversationBlock(sessionId: string): string | null {
  return useStore((s) => {
    if (!voiceInputSupported()) return 'Conversation mode needs a secure (https) page';
    const device = s.sessionMachine[sessionId];
    const slice = device ? s.machines[device] : undefined;
    const whisper = slice ? slice.whisper : s.whisper;
    if (!whisper || whisper.state !== 'ready') return 'Conversation mode needs voice input set up';
    if (!voiceModelReady(whisper.models ?? [], s.voiceLanguage)) return 'Conversation mode needs the voice model for your language';
    return null;
  });
}

/** Mount count of conversation panels: the mode ends when the last one goes. */
let panels = 0;

/**
 * Keeps the mode alive while a panel is on screen. A session switch remounts
 * the panel within the same tick, so only leaving every session view exits.
 */
export function useConversationPanelLifetime(): void {
  useEffect(() => {
    panels++;
    return () => {
      panels--;
      setTimeout(() => {
        if (panels === 0) exitConversation();
      }, 0);
    };
  }, []);
}
