import type { VoicePipelineStatus, VoiceRuntimeStatus } from '@lines/shared';

/** What the user said to the offer on this machine: never asked yet, took it, or declined. */
export type FastEnglishAnswer = 'accepted' | 'declined' | null;

/** What the composer shows about fast English dictation, if anything. */
export type FastEnglishOffer =
  | { kind: 'offer'; sizeLabel: string; install: 'installVoiceRuntime' | 'installVoiceModels' }
  | { kind: 'installing'; progress?: number; phase?: string }
  | { kind: 'failed'; message: string; install: 'installVoiceRuntime' | 'installVoiceModels' };

/**
 * Whether to offer, once, the local speech that sends English dictation to
 * Parakeet instead of whisper, and after a yes, how the install is going.
 *
 * Asked only on the user's own machine (the download lands there, and only the
 * owner may start it), for English or auto dictation, after they have dictated
 * at least once, and never again once answered. A bridge that does not report the
 * runtime or the speech models gets nothing: it cannot install them.
 */
export function fastEnglishOffer(input: {
  ownMachine: boolean;
  language: string;
  translate: boolean;
  runtime: VoiceRuntimeStatus | undefined;
  speech: VoicePipelineStatus | undefined;
  answer: FastEnglishAnswer;
  dictated: boolean;
}): FastEnglishOffer | null {
  const { runtime, speech, answer } = input;
  if (!input.ownMachine || input.translate || (input.language !== 'en' && input.language !== 'auto')) return null;
  if (!runtime || !speech || speech.ready) return null;
  const install = runtime.state === 'ready' ? 'installVoiceModels' : 'installVoiceRuntime';
  if (answer === 'accepted') {
    if (runtime.state === 'installing') return { kind: 'installing', progress: runtime.progress, phase: runtime.phase };
    if (speech.downloading) return { kind: 'installing', progress: speech.progress, phase: 'Downloading the speech models…' };
    if (runtime.state === 'error') return { kind: 'failed', message: runtime.message ?? 'The install failed.', install };
    if (speech.reason === 'error') return { kind: 'failed', message: speech.message ?? 'The download failed.', install };
    // Between the runtime finishing and the models starting: still on its way.
    return { kind: 'installing' };
  }
  if (answer === 'declined' || !input.dictated) return null;
  // Already on its way from Settings: nothing to ask.
  if (runtime.state === 'installing' || speech.downloading) return null;
  const sizeLabel = runtime.state === 'ready' ? '680 MB' : runtime.gpu ? '2 GB' : '1.3 GB';
  return { kind: 'offer', sizeLabel, install };
}
