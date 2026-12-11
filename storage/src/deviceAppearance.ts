import { isProjectColor, isProjectIcon, isSafeMachineLogo } from '@lines/shared';

/** What `PATCH /v1/devices/:id` may write. Absent: unchanged; null: cleared. */
export interface DevicePatch {
  name?: string;
  icon?: string | null;
  color?: string | null;
  logoSvg?: string | null;
}

/**
 * Parse a `PATCH /v1/devices/:id` body: any subset of `{ name, icon, color,
 * logoSvg }`. A name, when given, is 1-64 characters after trimming; icon and
 * colour are names from the shared project sets; the logo must pass
 * isSafeMachineLogo. Returns an error message for the first bad field, or for
 * a body that changes nothing.
 */
export function parseDevicePatch(body: unknown): { ok: true; data: DevicePatch } | { ok: false; error: string } {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const data: DevicePatch = {};
  if ('name' in raw) {
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name || name.length > 64) return { ok: false, error: 'name must be 1-64 characters' };
    data.name = name;
  }
  if ('icon' in raw) {
    if (raw.icon !== null && !isProjectIcon(raw.icon)) return { ok: false, error: 'unknown icon' };
    data.icon = raw.icon;
  }
  if ('color' in raw) {
    if (raw.color !== null && !isProjectColor(raw.color)) return { ok: false, error: 'unknown color' };
    data.color = raw.color;
  }
  if ('logoSvg' in raw) {
    if (raw.logoSvg !== null && !isSafeMachineLogo(raw.logoSvg)) {
      return { ok: false, error: 'logo must be a plain SVG without scripts or external references' };
    }
    data.logoSvg = raw.logoSvg;
  }
  if (Object.keys(data).length === 0) return { ok: false, error: 'nothing to change' };
  return { ok: true, data };
}
