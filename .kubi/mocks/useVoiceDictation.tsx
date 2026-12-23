import { createContext, useContext, type ReactNode } from 'react';
import { useVoiceDictation as appDictation, type VoiceDictation } from '../../web/src/lib/useVoiceDictation';

export * from '../../web/src/lib/useVoiceDictation';

// No mic or speech model behind Kubi's canvas, so an island can never start a
// recording itself. Inside <Dictating> the hook reports one already under way,
// with words heard and waves for what is still being transcribed; outside it
// nothing changes.
const Recording = createContext(false);

export function Dictating({ children }: { children?: ReactNode }) {
  return <Recording.Provider value={true}>{children}</Recording.Provider>;
}

/** A speech-like loudness probe for the phone's waveform. */
let phase = 0;
const speechLevel = () => {
  phase += 0.35;
  return 0.01 + 0.07 * (1 + Math.sin(phase) * Math.sin(phase / 3.7)) * Math.random();
};

const RECORDING: Partial<VoiceDictation> = {
  voice: 'recording',
  voiceLevel: speechLevel,
  elapsed: 12_000,
  limitSeconds: 600,
  remainingMs: null,
  voiceBlock: null,
  liveText: {
    committed: 'Move the retry delay into the socket layer, keep the backoff test, and',
    interim: '',
    pending: [
      [0.45, 0.7, 1, 0.7, 0.45],
      [0.7, 1, 0.45],
      [0.45, 1, 0.7, 1, 0.45, 0.7, 0.45],
      [0.45, 0.7, 1, 0.45],
    ],
  },
};

export function useVoiceDictation(...args: Parameters<typeof appDictation>): VoiceDictation {
  const real = appDictation(...args);
  return useContext(Recording) ? { ...real, ...RECORDING } : real;
}
