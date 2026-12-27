/**
 * The plan passage "Ask" attached to a session's composer: it goes with the next
 * message, and is kept with the draft until then.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'lines.planQuotes';
const QUOTE_MAX = 2000;

const listeners = new Set<() => void>();
let quotes: Record<string, string> | null = null;

function all(): Record<string, string> {
  if (quotes) return quotes;
  quotes = {};
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    for (const [id, quote] of Object.entries(kept)) if (typeof quote === 'string' && quote) quotes[id] = quote;
  } catch {
    /* nothing kept */
  }
  return quotes;
}

function save(next: Record<string, string>): void {
  quotes = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* gone after a reload */
  }
  for (const listener of listeners) listener();
}

export function planQuote(sessionId: string): string | null {
  return all()[sessionId] ?? null;
}

export function setPlanQuote(sessionId: string, quote: string | null): void {
  const { [sessionId]: _before, ...rest } = all();
  const text = quote?.trim().slice(0, QUOTE_MAX);
  save(text ? { ...rest, [sessionId]: text } : rest);
}

export function usePlanQuote(sessionId: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => planQuote(sessionId),
  );
}

/** A message about a passage of the plan, as the agent reads it. */
export function withPlanQuote(quote: string | null, text: string): string {
  return quote ? `On this passage of the plan:\n“${quote}”\n\n${text}`.trim() : text;
}

export function planQuoteSessionIds(): string[] {
  return Object.keys(all());
}

export function prunePlanQuotes(doomed: Set<string>): void {
  const kept = Object.entries(all()).filter(([id]) => !doomed.has(id));
  if (kept.length !== Object.keys(all()).length) save(Object.fromEntries(kept));
}
