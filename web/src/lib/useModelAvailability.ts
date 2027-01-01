import type { ModelProvider } from '@lines/shared';
import { useStore } from '../store';

/** The warning for a CLI the machine lacks or has out of date; undefined when fine or unreported. */
function cliWarning(status: { state: string } | null, name: string): string | undefined {
  if (!status || status.state === 'ok') return undefined;
  return status.state === 'missing' ? `${name} CLI is not installed on this machine` : `${name} CLI on this machine is out of date`;
}

/**
 * The `unavailable` / `warn` options of `modelSelectData` for a picker that is
 * not bound to a running session (run pickers): OpenAI models stay listed but
 * disabled until an account is connected, and either provider is disabled with
 * a warning while its CLI is missing.
 */
export function useModelAvailability(): {
  unavailable: Partial<Record<ModelProvider, string>>;
  warn: Partial<Record<ModelProvider, string>>;
} {
  const agy = useStore(s=>s.antigravity);
  const openaiConnected = useStore((s) => s.openaiAuth?.loggedIn === true);
  const claudeCli = useStore((s) => s.claudeCli);
  const codexCli = useStore((s) => s.codexCli);
  const claudeWarn = cliWarning(claudeCli, 'Claude Code');
  const codexWarn = cliWarning(codexCli, 'Codex');
  return {
    unavailable: {...(openaiConnected ? {} : { openai: 'Connect an OpenAI account in Settings' }),...(!agy || agy.reason ? {antigravity:agy?.reason || 'Antigravity unavailable'} : {})},
    warn: { ...(claudeWarn ? { anthropic: claudeWarn } : {}), ...(codexWarn ? { openai: codexWarn } : {}) },
  };
}
