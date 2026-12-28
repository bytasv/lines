/**
 * What is said in a recording, and when: for an agent that has to time something to it.
 *
 * The voice pipeline's models give each word its time. They hear English best, and are
 * there once conversation mode is set up. Otherwise the pauses are found by how loud the
 * recording is, and whisper, where this machine has it, says what is between them.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { looksEnglish, VOICE_STREAM_RATE as SR } from '@lines/shared';
import type { SpokenStretch, VoicePipeline, WhisperTranscribe } from './voicePipeline.ts';

/** What this machine hears with. */
export interface Ears {
  times: VoicePipeline['times'];
  transcribe: WhisperTranscribe;
}

export interface Heard {
  stretches: ({ from: number; to: number } & Partial<SpokenStretch>)[];
  /** Why there are no words, or no times for them. */
  missing?: string;
}

let ears: Ears = { times: () => null, transcribe: () => Promise.reject(new Error('Voice input is not set up.')) };
/** One for the whole bridge, given as it starts. */
export function hearWith(given: Ears): void {
  ears = given;
}

/** Heard with a stretch, on either side: its first and last sounds are soft. */
const LEAD_S = 0.15;

/** `wav`: 16 kHz, one channel, 16 bits. */
export async function hear(wav: Buffer, signal?: AbortSignal): Promise<Heard> {
  const spoken = await wordsIn(wav);
  if (spoken && looksEnglish(spoken.map((s) => s.text).join(' '))) return { stretches: spoken };

  const samples = samplesIn(wav);
  const stretches: Heard['stretches'] = (spoken ?? soundIn(samples)).map(({ from, to }) => ({ from, to }));
  let language = 'auto';
  try {
    // The longest first: it says best which language this is.
    for (const s of [...stretches].sort((a, b) => b.to - b.from - (a.to - a.from))) {
      signal?.throwIfAborted();
      const clip = wavOf(samples.subarray(Math.max(0, Math.round((s.from - LEAD_S) * SR)), Math.round((s.to + LEAD_S) * SR)));
      s.text = await ears.transcribe(clip.toString('base64'), { language, translate: false, onLanguage: (heard) => (language = heard) });
    }
  } catch (err) {
    if (spoken) return { stretches: spoken, missing: 'This does not sound like English, which this machine hears best: the words may be wrong, their times are not.' };
    return { stretches, missing: `Where there is sound is known, not what is said: ${err instanceof Error ? err.message : String(err)}` };
  }
  return {
    stretches,
    missing: spoken
      ? 'No times for single words: they are there for English alone.'
      : 'No times for single words: those need the speech models of conversation mode, which the user can download in Settings → Voice input.',
  };
}

/** Null without the pipeline's models, or when they fail. */
async function wordsIn(wav: Buffer): Promise<SpokenStretch[] | null> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lines-hear-'));
  try {
    const file = path.join(dir, 'speech.wav');
    await fs.writeFile(file, wav, { mode: 0o600 });
    return await ears.times(file);
  } catch (err) {
    console.warn('[voice] no words from a recording:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Loudness is told apart this many times a second. */
const STEPS = 50;
const PAUSE_S = 0.25;
const SHORTEST_S = 0.1;

/** Where there is sound: what lies between the pauses, however quiet the recording is as a whole. */
export function soundIn(samples: Int16Array): { from: number; to: number }[] {
  const n = SR / STEPS;
  const loud = Array.from({ length: Math.floor(samples.length / n) }, (_, i) => Math.hypot(...samples.subarray(i * n, (i + 1) * n)) / Math.sqrt(n));
  const top = [...loud].sort((a, b) => a - b)[Math.floor(loud.length * 0.95)] ?? 0;
  const quiet = Math.max(30, top * 0.03);
  const found: { from: number; to: number }[] = [];
  loud.forEach((level, i) => {
    if (level < quiet) return;
    const last = found.at(-1);
    if (last && i / STEPS - last.to < PAUSE_S) last.to = (i + 1) / STEPS;
    else found.push({ from: i / STEPS, to: (i + 1) / STEPS });
  });
  return found.filter((s) => s.to - s.from >= SHORTEST_S);
}

function samplesIn(wav: Buffer): Int16Array {
  let at = 12;
  while (at + 8 <= wav.length) {
    const size = wav.readUInt32LE(at + 4);
    if (wav.toString('latin1', at, at + 4) === 'data') {
      const bytes = wav.subarray(at + 8, at + 8 + size);
      return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~1)));
    }
    at += 8 + size + (size % 2);
  }
  return new Int16Array();
}

function wavOf(samples: Int16Array): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.byteLength, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(SR, 24);
  head.writeUInt32LE(SR * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([head, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]);
}
