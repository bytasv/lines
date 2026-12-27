import { useStore } from '../store';
import { isIos, isStandalone, pushSupported } from './push';
import { pushPrompt, type PushPrompt } from './pushPrompt';

/** `pushPrompt` for the browser this runs in. */
export function usePushPrompt(): PushPrompt {
  const alertsEnabled = useStore((s) => s.alertsEnabled);
  const permission = useStore((s) => s.notifyPermission);
  return pushPrompt({
    alertsEnabled,
    permission,
    supported: pushSupported(),
    needsHomeScreen: isIos() && !isStandalone(),
  });
}
