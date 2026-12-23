/**
 * The keys of an open ask card (question, permission, plan), as actions. The
 * card owns what each action does; this only reads the key.
 *
 * Pure, tested in server/src/askKeys.test.ts.
 */

export type AskKeyAction =
  /** A number key: the option at `index` (0-based). */
  | { type: 'pick'; index: number }
  /** The number one past the options: the own-answer row. */
  | { type: 'own' }
  | { type: 'move'; delta: 1 | -1 }
  /** Space in a multiSelect question: toggle the focused row. */
  | { type: 'toggle' }
  | { type: 'enter' }
  /** Esc: back to (or fold) the card. */
  | { type: 'back' };

export interface AskKeyContext {
  /** How many numbered rows the card has (options, or decisions). */
  count: number;
  multi?: boolean;
  /** The card offers an own-answer row after the numbered ones. */
  own?: boolean;
  /** Focus is in a text field: its keys are its own. */
  typing?: boolean;
  /** A modifier is held (or an IME is composing): never ours. */
  modifiers?: boolean;
}

export function askKeyAction(key: string, ctx: AskKeyContext): AskKeyAction | null {
  if (ctx.typing || ctx.modifiers) return null;
  if (/^[1-9]$/.test(key)) {
    const n = Number(key);
    if (n <= ctx.count) return { type: 'pick', index: n - 1 };
    if (ctx.own && n === ctx.count + 1) return { type: 'own' };
    return null;
  }
  switch (key) {
    case 'ArrowDown':
      return { type: 'move', delta: 1 };
    case 'ArrowUp':
      return { type: 'move', delta: -1 };
    case ' ':
      return ctx.multi ? { type: 'toggle' } : null;
    case 'Enter':
      return { type: 'enter' };
    case 'Escape':
      return { type: 'back' };
    default:
      return null;
  }
}

/** Is this element a text field (so the card's keys stay out of it)? */
export function isTyping(el: { tagName?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}
