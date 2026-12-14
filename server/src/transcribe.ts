// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * Voice input: one dictated WAV in, its text out, through the local whisper.cpp
 * that `whisperCli.ts` found.
 *
 * The browser does the encoding (16 kHz mono WAV), so nothing here needs ffmpeg:
 * the bytes go to a scratch file, `whisper-cli` reads it, and the file is gone
 * again whatever happened. Transcriptions run one at a time — on a shared machine
 * the audio is a guest's but the CPU is the host's, and whisper will happily take
 * every core it is given.
 */
import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isVoiceLanguage, transcribeBudgetMs, VOICE_AUDIO_MAX_BYTES } from '@lines/shared';
import type { WhisperStatus } from '@lines/shared';
import { pickWhisperModel, whisperRefusalMessage, whisperStatus } from './whisperCli.ts';
import { createWhisperServer, whisperServerBinary, type WhisperServer } from './whisperServer.ts';

/** Waiting behind the running one. More than this is refused rather than queued
 *  for minutes nobody will wait through. */
export const TRANSCRIBE_MAX_QUEUED = 4;

export type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface TranscribeDeps {
  status?: () => WhisperStatus;
  execFile?: ExecFileFn;
  /** Parent of the per-request scratch directory. */
  tmpDir?: string;
  /** Overrides {@link transcribeBudgetMs}, which scales with the audio's length. */
  timeoutMs?: number;
  maxQueued?: number;
  /**
   * A kept-loaded `whisper-server`, tried before `whisper-cli` when one sits
   * beside it. Absent: `whisper-cli` only (what the tests use).
   */
  server?: { manager: WhisperServer; binary: (cliPath: string) => string | null };
}

/** After the server fails, `whisper-cli` alone is used for this long before the server is tried again. */
const SERVER_RETRY_MS = 60_000;

const defaultExecFile: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    nodeExecFile(file, args, { ...options, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr }));
      else resolve({ stdout, stderr });
    });
  });

/** A RIFF/WAVE header — cheap proof the bytes are what the recorder produces
 *  before they are handed to a native binary. */
function isWav(bytes: Buffer): boolean {
  return (
    bytes.length > 44 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE'
  );
}

/**
 * `-nt` output is the text alone, one segment per line. Silence comes back as a
 * `[BLANK_AUDIO]` marker (and noise as `[Music]`-style tags), which is not
 * something anyone meant to type.
 */
export function cleanTranscript(stdout: string): string {
  return stdout
    .split('\n')
    .map((line) => line.replace(/\[[A-Z_ ]+\]/g, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The last non-empty stderr line, which is where whisper-cli says what went wrong. */
function lastLine(text: unknown): string {
  const lines = String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? '';
}

export interface TranscribeOptions {
  /** `auto` or an ISO 639-1 code. Absent = `auto`. */
  language?: string;
  /** Translate the speech into English text. */
  translate?: boolean;
  /**
   * A live-preview pass over the open tail of a recording still in progress.
   * Never queued: refused with {@link TranscriberBusyError} whenever anything is
   * running or waiting, so previews can never delay a commit or the final pass.
   */
  interim?: boolean;
  /**
   * Conversation mode's clips: greedy decoding (one candidate, not five).
   * Deliberately not a shorter encoder window (`-ac`): it was 2x faster on
   * synthetic speech, but on real recordings it invented words — a phrase
   * repeated three times, "And you check" for "Can you check" — so it is not
   * used. The speed in conversation mode comes from locking the language
   * instead (see `onLanguage`), which spares whisper its detection pass.
   */
  fast?: boolean;
  /** Told which language whisper detected, when `language` is `auto`. Asking
   *  costs nothing extra: whisper detects anyway, this only reads its answer. */
  onLanguage?: (language: string) => void;
}

const FAST_ARGS = ['-bs', '1', '-bo', '1'];

/** An interim request refused because the transcriber was not idle. The caller
 *  skips that preview tick; it is not a failure worth showing. */
export class TranscriberBusyError extends Error {
  constructor() {
    super('Transcriber busy; preview skipped.');
    this.name = 'TranscriberBusyError';
  }
}

/**
 * The `whisper-cli` arguments after the model and the file. An English-only
 * model is always told `en` and never asked to translate: it can do neither
 * of the other things, and whisper would only warn and fall back anyway.
 */
export function languageArgs(multilingual: boolean, language: string, translate: boolean): string[] {
  if (!multilingual) return ['-l', 'en'];
  return ['-l', language, ...(translate ? ['-tr'] : [])];
}

export function createTranscriber(
  deps: TranscribeDeps = {},
): (audio: string, options?: TranscribeOptions) => Promise<string> {
  const status = deps.status ?? whisperStatus;
  const execFile = deps.execFile ?? defaultExecFile;
  const maxQueued = deps.maxQueued ?? TRANSCRIBE_MAX_QUEUED;
  let tail: Promise<unknown> = Promise.resolve();
  /** Accepted and not yet settled, the running one included. */
  let inFlight = 0;
  let serverFailedAt = 0;

  async function run(
    bytes: Buffer,
    language: string,
    translate: boolean,
    fast: boolean,
    wantLanguage: boolean,
  ): Promise<{ text: string; language?: string }> {
    const whisper = status();
    const refusal = whisperRefusalMessage(whisper);
    if (refusal || !whisper.path) throw new Error(refusal ?? 'Voice input is not available.');
    const model = pickWhisperModel(whisper.modelPaths ?? {}, language);
    if ('error' in model) throw new Error(model.error);
    const serverBin = deps.server && Date.now() - serverFailedAt > SERVER_RETRY_MS ? deps.server.binary(whisper.path) : null;
    if (deps.server && serverBin) {
      try {
        const r = await deps.server.manager.transcribe(serverBin, model.path, bytes, {
          // The English-only model can do neither another language nor translation.
          language: model.multilingual ? language : 'en',
          translate: model.multilingual && translate,
          detect: wantLanguage && model.multilingual && language === 'auto',
          timeoutMs: deps.timeoutMs ?? transcribeBudgetMs(bytes.length),
        });
        return { text: cleanTranscript(r.text), ...(r.language ? { language: r.language } : {}) };
      } catch (err) {
        // Never a lost transcription: whisper-cli takes this one, and the next minute's.
        serverFailedAt = Date.now();
        console.warn('[whisper-server]', err instanceof Error ? err.message : String(err), '— using whisper-cli');
      }
    }
    const dir = await fs.mkdtemp(path.join(deps.tmpDir ?? os.tmpdir(), 'lines-voice-'));
    try {
      const wav = path.join(dir, 'audio.wav');
      await fs.writeFile(wav, bytes, { mode: 0o600 });
      // Auto-detection is reported only in the JSON output (`-np` silences the log).
      const detect = wantLanguage && model.multilingual && language === 'auto';
      const jsonBase = path.join(dir, 'out');
      try {
        const { stdout } = await execFile(
          whisper.path,
          [
            '-m',
            model.path,
            '-f',
            wav,
            '-nt',
            '-np',
            ...languageArgs(model.multilingual, language, translate),
            ...(fast ? FAST_ARGS : []),
            ...(detect ? ['-oj', '-of', jsonBase] : []),
          ],
          { timeout: deps.timeoutMs ?? transcribeBudgetMs(bytes.length) },
        );
        let detected: string | undefined;
        if (detect) {
          try {
            const json = JSON.parse(await fs.readFile(`${jsonBase}.json`, 'utf8')) as { result?: { language?: unknown } };
            const lang = json.result?.language;
            if (typeof lang === 'string' && isVoiceLanguage(lang) && lang !== 'auto') detected = lang;
          } catch {
            // No JSON (an older whisper): the text is all that was asked for.
          }
        }
        return { text: cleanTranscript(stdout), ...(detected ? { language: detected } : {}) };
      } catch (err) {
        const e = err as { killed?: boolean; signal?: string | null; stderr?: unknown };
        if (e.killed || e.signal === 'SIGTERM') throw new Error('Transcription timed out.');
        const detail = lastLine(e.stderr);
        throw new Error(detail ? `Transcription failed: ${detail}` : 'Transcription failed.');
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  return async (audio: string, options: TranscribeOptions = {}) => {
    const language = options.language ?? 'auto';
    // Checked before it can become an argument to a native binary.
    if (!isVoiceLanguage(language)) throw new Error('That is not a language voice input knows.');
    // Checked on the encoded length first, so an oversized frame is refused
    // without decoding it.
    if (Math.floor((audio.length * 3) / 4) > VOICE_AUDIO_MAX_BYTES) {
      throw new Error('That recording is too long to transcribe.');
    }
    const bytes = Buffer.from(audio, 'base64');
    if (bytes.length > VOICE_AUDIO_MAX_BYTES) throw new Error('That recording is too long to transcribe.');
    if (!isWav(bytes)) throw new Error('That recording is not a WAV file.');
    if (options.interim && inFlight > 0) throw new TranscriberBusyError();
    if (inFlight > maxQueued) throw new Error('This machine is busy transcribing — try again in a moment.');
    inFlight++;
    const result = tail.then(() =>
      run(bytes, language, options.translate === true, options.fast === true, Boolean(options.onLanguage)),
    );
    // The chain must survive a failed transcription, or one error would refuse
    // every later one.
    tail = result.catch(() => undefined);
    try {
      const { text, language: detected } = await result;
      if (detected) options.onLanguage?.(detected);
      return text;
    } finally {
      inFlight--;
    }
  };
}

/** The bridge's kept-loaded whisper-server, shared by its one transcriber. */
export const whisperServer = createWhisperServer();

/** The bridge's one transcriber: one queue per machine, shared by every user context. */
export const transcribe = createTranscriber({ server: { manager: whisperServer, binary: whisperServerBinary } });
