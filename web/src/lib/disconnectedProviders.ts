import type { ModelProvider } from '@lines/shared';

export function disconnectedProviders(
  claude: { loggedIn: boolean } | null,
  openai: { loggedIn: boolean } | null,
  antigravity: { reason: string } | undefined,
  recovering: boolean,
): ModelProvider[] {
  const missing: ModelProvider[] = [];
  if (claude && !claude.loggedIn && !recovering) missing.push('anthropic');
  if (openai && !openai.loggedIn) missing.push('openai');
  if (antigravity?.reason) missing.push('antigravity');
  return missing;
}
