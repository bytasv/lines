import { useEffect, useRef, useState } from 'react';
import {
  VOICE_COMMIT_SECONDS,
  VOICE_CUT_SEARCH_SECONDS,
  VOICE_INITIAL_SECONDS,
  VOICE_INTERIM_TICK_SECONDS,
  VOICE_LANGUAGES,
  VOICE_MAX_SECONDS,
  voiceLimitWarning,
  voiceModelReady,
  whisperModelFor,
} from '@lines/shared';
import { useStore } from '../store';
import { transcribeAudio } from '../ws';
import { useSessionMachine } from './can';
import { commitOutcome, joinTranscript } from './dictationCommit';
import { speechBursts, startVoiceRecording, voiceInputSupported, type VoiceRecording } from './voiceRecorder';

/** What went wrong asking for the mic, in words — the DOMException names are not. */
function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone access was refused.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  return err instanceof Error ? err.message : 'Could not start the microphone.';
}

/** `m:ss`, for the recording timer. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export { appendTranscript } from './dictationCommit';

/** How often the live loop looks at the recording; the transcription work is
 *  paced by the audio thresholds, this mostly paces the pending waves. */
const LIVE_TICK_MS = 250;
/** Audio per bar of the pending waves. */
const PENDING_BAR_SECONDS = 0.1;
/** Only the newest this-many bars (6 s) of untranscribed audio become placeholders. */
const PENDING_MAX_BARS = 60;
/** A quiet stretch this long splits the pending waves into two words. */
const PENDING_WORD_GAP_SECONDS = 0.2;
const PENDING_GAP_BARS = Math.round(PENDING_WORD_GAP_SECONDS / PENDING_BAR_SECONDS);
/** The heights pending waves are drawn in, as parts of the line's height:
 *  abstract steps rather than the real loudness. */
const WAVE_HEIGHTS = [0.45, 0.7, 1];
/** Which of {@link WAVE_HEIGHTS} each bar takes, by its place in the recording. */
const WAVE_PATTERN = [1, 2, 0, 2, 1, 2, 0, 1, 2, 1, 0, 2];

/**
 * The speech in samples `[from, to)` as placeholder words: the newest
 * {@link PENDING_MAX_BARS} bars, split into bursts of speech on pauses, each
 * bar given an abstract height. Bars sit on a fixed grid of the recording, so a
 * bar keeps its height (and a word its shape) as the waves grow.
 */
function pendingWaves(recording: VoiceRecording, from: number, to: number): number[][] {
  const bar = Math.round(PENDING_BAR_SECONDS * recording.sampleRate);
  const last = Math.floor(to / bar);
  const first = Math.max(Math.ceil(from / bar), last - PENDING_MAX_BARS);
  if (last <= first) return [];
  const levels = recording.levels(first * bar, last * bar, last - first);
  return speechBursts(levels, PENDING_GAP_BARS).map(([start, end]) =>
    Array.from({ length: end - start }, (_, i) => {
      const step = WAVE_PATTERN[(first + start + i) % WAVE_PATTERN.length];
      // A word's ends are never the tallest, so it reads as one shape.
      const edge = i === 0 || i === end - start - 1;
      return WAVE_HEIGHTS[edge ? Math.min(step, 1) : step];
    }),
  );
}

/** What has been heard so far while recording: `committed` is final, `interim`
 *  a preview of the open tail that the next pass may rewrite, and `pending` the
 *  speech after it that no text covers yet: one entry per burst of speech, the
 *  heights (0..1 of the line) of its bars — abstract, word-shaped waves. */
export interface LiveText {
  committed: string;
  interim: string;
  pending: number[][];
}

const NO_LIVE_TEXT: LiveText = { committed: '', interim: '', pending: [] };

export type VoiceState = 'idle' | 'recording' | 'transcribing';

export interface VoiceDictation {
  voice: VoiceState;
  voiceError: string | null;
  setVoiceError: (error: string | null) => void;
  /** The live recording's loudness probe, for a waveform; null when not recording. */
  voiceLevel: (() => number) | null;
  /** Milliseconds recorded so far. */
  elapsed: number;
  /** Milliseconds until the limit stops the recording, inside the warning
   *  window only; null otherwise and when not recording. */
  remainingMs: number | null;
  /** The live recording's limit, in seconds: where the timer runs to. */
  limitSeconds: number;
  /** The limit can still be pushed out — it is below the ceiling. */
  canExtend: boolean;
  /** Push the live recording's limit out by one extend. */
  extend: () => void;
  /** The live preview while recording. Nothing reaches the field until
   *  `finish`; this is only for showing. */
  liveText: LiveText;
  /** Why the mic cannot record, or null. */
  voiceBlock: string | null;
  /** Settings → Voice input can fix `voiceBlock`. */
  voiceBlockActionable: boolean;
  start: () => Promise<void>;
  finish: () => Promise<void>;
  cancel: () => void;
  /**
   * The transcript in flight has somewhere to go even if the owner unmounts: a
   * Send pressed while dictating. Unmounting then hands it to `onDetachedText`
   * instead of dropping it. Spent when the dictation ends or is cancelled.
   */
  commit: (onDetachedText: (text: string) => void) => void;
}

/**
 * Local dictation into whatever field the caller owns: record, transcribe on the
 * session's machine, and hand the text to `onText`. Shared by every mic so the
 * composer and the cards cannot drift on what "blocked" or "failed" means.
 *
 * `onText` is read through a ref, so a transcript that lands after a re-render
 * reaches the latest closure rather than the one that started the recording.
 */
export function useVoiceDictation(sessionId: string, onText: (text: string) => void): VoiceDictation {
  const remote = useSessionMachine(sessionId);
  /**
   * Voice input's transcriber is the *session's* machine's, not the one the UI is
   * pointed at: a shared session's audio goes to its host, so the mic follows the
   * host's install. The global copy only for a session whose machine is unknown.
   */
  const whisper = useStore((s) => {
    const slice = remote.deviceId !== null ? s.machines[remote.deviceId] : undefined;
    return slice ? slice.whisper : s.whisper;
  });
  const [voice, setVoice] = useState<VoiceState>('idle');
  const [voiceStartedAt, setVoiceStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [limitSeconds, setLimitSeconds] = useState(VOICE_INITIAL_SECONDS);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [liveText, setLiveText] = useState<LiveText>(NO_LIVE_TEXT);
  /**
   * Live dictation. The recording is cut into chunks, each transcribed once
   * ("committed"); only the open tail from `commitStartRef` (a sample index at
   * the recording's own rate) is re-transcribed as a preview, and `finish`
   * transcribes just that tail. One commit and one preview in flight at most.
   */
  const committedRef = useRef('');
  const commitStartRef = useRef(0);
  const commitRef = useRef<Promise<void> | null>(null);
  const interimBusyRef = useRef(false);
  /** Where the last preview's audio ended, so the next waits for new audio. */
  const interimEndRef = useRef(0);
  /** Where the audio the shown text covers ends; after it are the pending waves. */
  const shownEndRef = useRef(0);
  /** The last preview shown and the tail start it covered: an empty commit over
   *  words the preview showed must not erase them. */
  const lastInterimRef = useRef({ base: 0, text: '' });
  /** After a failed or held-back commit, the next waits until the capture reaches
   *  this sample, rather than retrying on every tick. */
  const commitRetryAtRef = useRef(0);
  const recordingRef = useRef<VoiceRecording | null>(null);
  /** Bumped by `cancel`, so a transcription already in flight is dropped. */
  const generationRef = useRef(0);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  /** Set by `commit`: where the transcript goes if the owner unmounts first. */
  const detachedRef = useRef<((text: string) => void) | null>(null);
  const ownMachine = useStore((s) => (s.access?.scope ?? 'owner') === 'owner') && !remote.isRemote;
  const where = ownMachine ? 'this machine' : 'the host’s machine';
  // The user's own choice, even on somebody else's machine: it is their speech.
  const voiceLanguage = useStore((s) => s.voiceLanguage);
  const voiceTranslate = useStore((s) => s.voiceTranslate);
  const voiceLanguageLabel = VOICE_LANGUAGES.find((l) => l.code === voiceLanguage)?.label ?? voiceLanguage;
  const voiceModel = whisperModelFor(voiceLanguage);
  /**
   * Why the mic cannot record, or null. Rendered rather than hidden, like a model
   * whose CLI is missing: an absent button reads as "this app has no voice
   * input", a disabled one with a reason says what to install. Ignored once a
   * recording has started, so a status flip mid-recording cannot strand it.
   */
  const voiceBlock =
    voice !== 'idle'
      ? null
      : !voiceInputSupported()
        ? 'Voice input needs a secure (https) page'
        : !whisper
          ? 'This bridge does not report voice input'
          : whisper.state === 'missing-binary'
            ? `Voice input needs whisper.cpp on ${where}`
            : whisper.state === 'outdated'
              ? `whisper.cpp on ${where} is out of date`
              : !voiceModelReady(whisper.models ?? [], voiceLanguage)
                ? `${voiceLanguage === 'auto' ? 'Voice input' : `Dictating in ${voiceLanguageLabel}`} needs a one-time ` +
                  `model download (${voiceModel.sizeLabel}) on ${where}`
                : null;
  /** Settings → Voice input carries the install command and the model download —
   *  but only for your own machine; a guest's copy of Settings has no such pane,
   *  and it would describe the wrong computer anyway. */
  const voiceBlockActionable = voiceBlock !== null && ownMachine && voiceInputSupported();

  // The recording timer, and letting go of the mic if the owner unmounts
  // mid-recording (switching sessions remounts the composer).
  useEffect(() => {
    if (voice !== 'recording') return;
    const timer = setInterval(() => setElapsed(Date.now() - voiceStartedAt), 250);
    return () => clearInterval(timer);
  }, [voice, voiceStartedAt]);
  // A committed transcript is redirected rather than dropped: no more renders will
  // reassign `onTextRef`, so the in-flight `finish` reaches the detached handler.
  useEffect(
    () => () => {
      if (detachedRef.current) onTextRef.current = detachedRef.current;
      else generationRef.current += 1;
      recordingRef.current?.cancel();
    },
    [],
  );
  // However the dictation ended, a commit is spent with it.
  useEffect(() => {
    if (voice === 'idle') detachedRef.current = null;
  }, [voice]);
  /** In state rather than read off the ref so a waveform re-renders when a
   *  recording starts. */
  const [voiceLevel, setVoiceLevel] = useState<(() => number) | null>(null);

  const resetLive = () => {
    committedRef.current = '';
    commitStartRef.current = 0;
    commitRef.current = null;
    interimBusyRef.current = false;
    interimEndRef.current = 0;
    shownEndRef.current = 0;
    lastInterimRef.current = { base: 0, text: '' };
    commitRetryAtRef.current = 0;
    setLiveText(NO_LIVE_TEXT);
  };

  /** Throw the recording away, and any transcript still on its way. */
  const cancel = () => {
    generationRef.current += 1;
    resetLive();
    detachedRef.current = null;
    recordingRef.current?.cancel();
    recordingRef.current = null;
    setVoiceLevel(null);
    setVoice('idle');
  };

  /** Stop, transcribe on the session's machine, and hand the text over. A
   *  failure leaves the field exactly as it was. */
  const finish = async () => {
    const recording = recordingRef.current;
    if (!recording) return;
    const generation = generationRef.current;
    recordingRef.current = null;
    setVoiceLevel(null);
    setVoice('transcribing');
    try {
      // Capture stops now; the tail starts wherever a commit still in flight
      // leaves it (past its cut on success, at its start on failure).
      const tailStart = (commitRef.current ?? Promise.resolve()).then(() => commitStartRef.current);
      const audio = await recording.stop(tailStart);
      const tail = audio
        ? await transcribeAudio(
            audio,
            { language: voiceLanguage, translate: voiceTranslate },
            remote.deviceId ?? undefined,
          )
        : '';
      if (generation !== generationRef.current) return;
      const text = joinTranscript(committedRef.current, tail);
      if (!text) setVoiceError('Nothing was heard in that recording.');
      else onTextRef.current(text);
    } catch (err) {
      if (generation !== generationRef.current) return;
      setVoiceError(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      if (generation === generationRef.current) {
        resetLive();
        setVoice('idle');
      }
    }
  };

  const start = async () => {
    setVoiceError(null);
    resetLive();
    try {
      // The limit is warned about and can be extended up to the ceiling; when it
      // does stop capture, transcribing what was caught is the least surprising
      // thing to do with it.
      const recording = await startVoiceRecording({ onLimit: () => void finishRef.current() });
      recordingRef.current = recording;
      setVoiceLevel(() => recording.level);
      setVoiceStartedAt(Date.now());
      setElapsed(0);
      setLimitSeconds(VOICE_INITIAL_SECONDS);
      setVoice('recording');
    } catch (err) {
      setVoiceError(micErrorMessage(err));
    }
  };
  // The limit fires long after `start`'s render; it must reach this render's
  // `finish`, which carries the current language settings.
  const finishRef = useRef(finish);
  finishRef.current = finish;

  /**
   * One step of the live loop: commit the open tail once it is long enough,
   * otherwise refresh the preview once enough new audio has arrived. Replies
   * from a cancelled or finished recording are dropped by the generation and
   * recording checks.
   */
  const liveTick = () => {
    const recording = recordingRef.current;
    if (!recording) return;
    const generation = generationRef.current;
    const rate = recording.sampleRate;
    const now = recording.capturedSamples();
    const base = commitStartRef.current;
    const options = { language: voiceLanguage, translate: voiceTranslate };
    const deviceId = remote.deviceId ?? undefined;
    // Speech no text covers yet shows as waves.
    const pending = pendingWaves(recording, shownEndRef.current, now);
    setLiveText((live) => ({ ...live, pending }));
    if (!commitRef.current && now - base > VOICE_COMMIT_SECONDS * rate && now >= commitRetryAtRef.current) {
      const cut = recording.quietestCut(now - VOICE_CUT_SEARCH_SECONDS * rate, now);
      // Left uncommitted: the range folds into the next chunk, or Finish's tail,
      // and the next try waits for new audio.
      const holdBack = () => {
        commitRetryAtRef.current = recording.capturedSamples() + VOICE_INTERIM_TICK_SECONDS * rate;
      };
      commitRef.current = (async () => {
        try {
          const audio = await recording.snapshot(base, cut);
          const text = audio ? await transcribeAudio(audio, options, deviceId) : '';
          if (generation !== generationRef.current) return;
          const preview = lastInterimRef.current;
          const previewText = preview.base === base ? preview.text : '';
          if (commitOutcome({ text, previewText }) === 'retry') {
            // An empty commit over words the preview showed: advancing would erase them.
            holdBack();
            return;
          }
          committedRef.current = joinTranscript(committedRef.current, text);
          commitStartRef.current = cut;
          commitRetryAtRef.current = 0;
          // The preview covered the committed part too; the next one starts at the
          // cut, and until it lands the audio past the cut shows as bars.
          shownEndRef.current = cut;
          setLiveText((live) => ({ ...live, committed: committedRef.current, interim: '' }));
        } catch {
          if (generation === generationRef.current) holdBack();
        } finally {
          if (generation === generationRef.current) commitRef.current = null;
        }
      })();
      return;
    }
    // A preview would only be refused behind the commit, so it is not sent.
    if (commitRef.current || interimBusyRef.current) return;
    if (now - Math.max(base, interimEndRef.current) < VOICE_INTERIM_TICK_SECONDS * rate) return;
    interimBusyRef.current = true;
    interimEndRef.current = now;
    void (async () => {
      try {
        const audio = await recording.snapshot(base, now);
        if (!audio) return;
        const text = await transcribeAudio(audio, { ...options, interim: true }, deviceId);
        if (
          generation !== generationRef.current ||
          recordingRef.current !== recording ||
          commitStartRef.current !== base
        ) {
          return;
        }
        shownEndRef.current = now;
        lastInterimRef.current = { base, text };
        setLiveText({
          committed: committedRef.current,
          interim: text,
          pending: pendingWaves(recording, now, recording.capturedSamples()),
        });
      } catch {
        // Busy (another transcription is running) or failed: skip this tick.
      } finally {
        if (generation === generationRef.current) interimBusyRef.current = false;
      }
    })();
  };
  const liveTickRef = useRef(liveTick);
  liveTickRef.current = liveTick;
  useEffect(() => {
    if (voice !== 'recording') return;
    const timer = setInterval(() => liveTickRef.current(), LIVE_TICK_MS);
    return () => clearInterval(timer);
  }, [voice]);

  return {
    voice,
    voiceError,
    setVoiceError,
    voiceLevel,
    elapsed,
    remainingMs: voice === 'recording' ? voiceLimitWarning(elapsed, limitSeconds) : null,
    limitSeconds,
    canExtend: limitSeconds < VOICE_MAX_SECONDS,
    extend: () => {
      const recording = recordingRef.current;
      if (recording) setLimitSeconds(recording.extend());
    },
    liveText,
    voiceBlock,
    voiceBlockActionable,
    start,
    finish,
    cancel,
    commit: (onDetachedText) => {
      detachedRef.current = onDetachedText;
    },
  };
}
