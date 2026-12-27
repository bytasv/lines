/** What stands between this device and its notifications; null when nothing does, or alerts are off. */
export type PushPrompt = 'home-screen' | 'ask' | 'blocked' | null;

/**
 * What this device still needs before it can show notifications.
 *
 * The Alerts switch is synced, but permission belongs to one browser on one web
 * address: on a new device, or after a change of address, alerts are already on
 * while nobody has been asked. That is not the same as having been refused.
 *
 * Nothing is imported here, so a `node:test` can import it (see `./pointer.ts`).
 */
export function pushPrompt(device: {
  alertsEnabled: boolean;
  /** `NotificationPermission`, spelled out: the server's typecheck has no DOM types. */
  permission: 'default' | 'denied' | 'granted';
  /** Whether this browser can do Web Push. */
  supported: boolean;
  /** iOS outside the home-screen app. */
  needsHomeScreen: boolean;
}): PushPrompt {
  if (!device.alertsEnabled || device.permission === 'granted') return null;
  // Before the permission: a Safari tab on iOS has no `Notification`, which reads as denied.
  if (device.needsHomeScreen) return 'home-screen';
  return device.supported && device.permission === 'default' ? 'ask' : 'blocked';
}
