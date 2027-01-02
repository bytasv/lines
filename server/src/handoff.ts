/**
 * What the next model, or the same one after a restart, has to be told word for word: work
 * that stopped with its process, and what a summary of a conversation loses. Pure; the
 * session manager decides when it is said (see switchProvider and endLostTasks).
 */
import { KUBI_AGENT_NAME } from '@lines/shared';
import type { Attachment, BackgroundTaskInfo, TranscriptEvent } from '@lines/shared';

export interface LostTask {
  id: string;
  description: string;
  toolUseId?: string;
  /** A helper, rather than a command. */
  helper: boolean;
  /** One that works in Kubi. */
  kubi: boolean;
  brief?: string;
  /** What the user had asked for, when the engine keeps the brief to itself (codex). */
  asked?: string;
}

/** What the transcript knows of these tasks: their card, and what they were told to do. */
export function lostTasks(events: readonly TranscriptEvent[], tasks: readonly BackgroundTaskInfo[]): LostTask[] {
  return tasks.map((task) => {
    let toolUseId: string | undefined;
    let type: unknown;
    let brief: string | undefined;
    let asked: string | undefined;
    for (let i = events.length - 1; i >= 0; i--) {
      const { kind, data } = events[i]!;
      if (kind === 'user' && brief === undefined && toolUseId && type !== undefined) {
        asked = (data as { text?: string }).text;
        break;
      }
      if (kind !== 'sdk') continue;
      const msg = data as { type?: string; subtype?: string; task_id?: unknown; tool_use_id?: unknown; subagent_type?: unknown; message?: { content?: unknown } };
      if (!toolUseId && msg.subtype === 'task_started' && msg.task_id === task.id) {
        toolUseId = typeof msg.tool_use_id === 'string' ? msg.tool_use_id : undefined;
        type = msg.subagent_type ?? null;
        if (!toolUseId) break;
      }
      if (!toolUseId || msg.type !== 'assistant' || !Array.isArray(msg.message?.content)) continue;
      const call = (msg.message.content as { type?: string; id?: unknown; input?: Record<string, unknown> }[]).find(
        (b) => b?.type === 'tool_use' && b.id === toolUseId,
      );
      if (!call) continue;
      type = call.input?.subagent_type ?? type;
      if (typeof call.input?.prompt === 'string' && call.input.prompt.trim()) {
        brief = call.input.prompt;
        break;
      }
    }
    return {
      id: task.id,
      description: task.description,
      toolUseId,
      helper: task.type === 'local_agent',
      kubi: type === KUBI_AGENT_NAME,
      ...(brief ? { brief } : asked ? { asked } : {}),
    };
  });
}

/** That these stopped, and what to do about it. */
export function lostTasksText(tasks: readonly LostTask[], why: string): string {
  return [
    `${why} That stopped ${tasks.length === 1 ? 'work' : 'several things'} in the background before it was done:`,
    ...tasks.map((t) => {
      const given = t.brief ? `\n\nIts brief was:\n\n${t.brief}` : t.asked ? `\n\nThe user had asked for it with:\n\n${t.asked}` : '';
      if (t.kubi) {
        return (
          `**"${t.description}", work in Kubi.** Start it again now with a new helper, without waiting for a message. Tell the helper to read what is ` +
          `on the canvas first, and to do only what is still missing. Then say in one line that it goes on, and end your turn.${given}`
        );
      }
      return t.helper
        ? `**"${t.description}", a sub-agent.** Start it again if its result is still needed.${given}`
        : `**The command "${t.description}".** Start it again if it is still needed.`;
    }),
  ].join('\n\n');
}

/** The last reports of Kubi helpers, newest last: they name what was made, with its ids. */
export function kubiReports(events: readonly TranscriptEvent[], max = 3): string[] {
  const helpers = new Map<string, string>();
  const out: string[] = [];
  for (const { kind, data } of events) {
    if (kind !== 'sdk') continue;
    const msg = data as { type?: string; subtype?: string; task_id?: unknown; subagent_type?: unknown; status?: unknown; summary?: unknown; description?: unknown };
    if (msg.type !== 'system') continue;
    if (msg.subtype === 'task_started' && msg.subagent_type === KUBI_AGENT_NAME) helpers.set(String(msg.task_id), String(msg.description ?? 'Work in Kubi'));
    if (msg.subtype !== 'task_notification' || msg.status !== 'completed' || typeof msg.summary !== 'string' || !msg.summary.trim()) continue;
    const name = helpers.get(String(msg.task_id));
    if (name) out.push(`"${name}":\n${msg.summary.trim()}`);
  }
  return out.slice(-max);
}

/** Every file the user has attached, once each, newest last. */
export function attachedBefore(events: readonly TranscriptEvent[], pathOf: (att: Attachment) => string | null, max = 20): string[] {
  const out = new Map<string, string>();
  for (const { kind, data } of events) {
    if (kind !== 'user' && kind !== 'interject') continue;
    for (const att of (data as { attachments?: Attachment[] }).attachments ?? []) {
      const file = pathOf(att);
      if (file) out.set(file, `- ${att.name}: ${file}`);
    }
  }
  return [...out.values()].slice(-max);
}
