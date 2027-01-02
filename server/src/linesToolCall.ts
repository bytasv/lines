/**
 * One call of Lines' own tools that came in over HTTP, from codex's child or Antigravity's
 * (`/lines-mcp` in index.ts), from the dispatcher to its answer.
 *
 * Codex waits as long as a card takes. Antigravity cuts a call off after 180 seconds, and
 * nothing it is sent changes that, while a card often waits longer: so its call is answered
 * as soon as the card is up, and what came of it reaches the agent as news that starts its
 * next turn (`SessionManager.noteCallOutcome`).
 */
import { createMcpDispatcher, type McpToolSession } from './mcpWorkflowTools.ts';
import type { UserContext } from './userContext.ts';
import type { McpToolResult } from './workerProtocol.ts';

/**
 * How long codex's call, and with it the card, waits. Under codex's own tool timeout
 * (`tool_timeout_sec`, 30 minutes), so the card expires while codex still listens and a
 * late click cannot start a session its agent never hears about.
 */
const CODEX_CARD_TIMEOUT_MS = 25 * 60_000;
/** Short enough to answer before Antigravity gives up. */
const AGY_CALL_MS = 150_000;
/** Calls that can take longer than that, and lose nothing by being made again. */
const ASK_AGAIN = new Set(['list_components', 'gen_job_status']);

const say = (text: string): McpToolResult => ({ content: [{ type: 'text', text }] });

export const CARD_IS_UP =
  'The user has the card in front of them, and may take their time. Nothing has been done yet. End your turn now, without calling this again: ' +
  'their answer, and what came of it, reaches you in a message.';
export const STILL_WORKING = 'Still working on it. Call this again with the same arguments to go on waiting.';

export async function runLinesCall(
  ctx: UserContext,
  call: {
    tool: string;
    args: Record<string, unknown>;
    /** The session calling, with what it may do; absent when none could be told. */
    session?: McpToolSession;
    /** An Antigravity session: itself, or a Kubi job of its. */
    agy?: 'session' | 'job';
    signal: AbortSignal;
    /** Called once. */
    answer: (result: McpToolResult) => void;
    waitMs?: number;
  },
): Promise<void> {
  const { tool, session, agy, signal } = call;
  let answered = false;
  const answer = (result: McpToolResult) => {
    if (answered) return;
    answered = true;
    call.answer(result);
  };
  let cardUp = false;
  const approve: McpToolSession['approve'] = (name, input) => {
    if (!agy) return ctx.sessions.askLinesTool(session!.sessionId, name, input, AbortSignal.any([signal, AbortSignal.timeout(CODEX_CARD_TIMEOUT_MS)]));
    // A helper ends with its turn: there would be nobody to bring the answer to.
    if (agy === 'job') {
      return Promise.resolve({ allow: false, message: 'A helper cannot ask the user. Leave this out, and say in your report that it is needed.' });
    }
    // Not tied to the request, which is over long before the card is.
    return ctx.sessions.askLinesTool(session!.sessionId, name, input, new AbortController().signal, () => {
      cardUp = true;
      answer(say(CARD_IS_UP));
    });
  };
  const again = agy && ASK_AGAIN.has(tool) ? setTimeout(() => answer(say(STILL_WORKING)), call.waitMs ?? AGY_CALL_MS) : undefined;
  const result = await createMcpDispatcher(ctx, session && { ...session, approve }, { allowWrites: false, allowNoCard: true })(tool, call.args).finally(() =>
    clearTimeout(again),
  );
  if (cardUp) {
    ctx.sessions.noteCallOutcome(session!.sessionId, tool, result.content.map((c) => (c.type === 'text' ? c.text : '')).filter(Boolean).join('\n'));
  } else {
    answer(result);
  }
}
