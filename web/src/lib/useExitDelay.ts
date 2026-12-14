import { useEffect, useState } from 'react';

/**
 * Keeps an element mounted for `ms` after `show` turns off, so its exit
 * animation can play: `exiting` is the state to style it leaving.
 */
export function useExitDelay(show: boolean, ms: number): 'hidden' | 'shown' | 'exiting' {
  const [state, setState] = useState<'hidden' | 'shown' | 'exiting'>(show ? 'shown' : 'hidden');
  useEffect(() => {
    if (show) {
      setState('shown');
      return;
    }
    setState((s) => (s === 'hidden' ? s : 'exiting'));
    const timer = setTimeout(() => setState('hidden'), ms);
    return () => clearTimeout(timer);
  }, [show, ms]);
  return state;
}
