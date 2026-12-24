import fs from 'node:fs';
import path from 'node:path';
import type { FileSnapshotData, TranscriptEvent } from '@lines/shared';

/**
 * Which files each session edited, read off its transcript events.
 *
 * An edit counts once its tool result comes back clean, so a denied or failed
 * one never does. Only edit tools are seen: a file changed from Bash (sed, a
 * code generator) leaves no path to record.
 *
 * In memory only. The transcript is the durable record, and `load` replays it
 * through the same reducer after a restart.
 */
export class EditLedger {
  private files = new Map<string, Map<string, number>>();
  /** Edits announced but not settled: session -> tool use id -> paths. */
  private pending = new Map<string, Map<string, string[]>>();
  private loaded = new Set<string>();

  /** Feed one event; returns the files it confirms as edited (canonical paths). */
  observe(sessionId: string, event: TranscriptEvent, cwd: string): string[] {
    if (event.kind === 'file-snapshot') {
      const snap = event.data as FileSnapshotData;
      if (snap.toolUseId && snap.filePath) this.announce(sessionId, snap.toolUseId, [snap.filePath]);
      return [];
    }
    if (event.kind !== 'sdk') return [];
    const msg = event.data as {
      type?: string;
      message?: { content?: unknown };
      _codex?: { status?: string };
    } | null;
    if ((msg?.type !== 'assistant' && msg?.type !== 'user') || !Array.isArray(msg.message?.content)) return [];

    const edited: string[] = [];
    for (const block of msg.message.content as Record<string, unknown>[]) {
      if (block?.type === 'tool_use' && block.name === 'ApplyPatch') {
        // Codex names every file of a patch on the call itself, and sends no snapshot.
        const changes = (block.input as { changes?: unknown } | undefined)?.changes;
        if (!Array.isArray(changes)) continue;
        const paths = changes.map((c) => String((c as { path?: unknown })?.path ?? '')).filter(Boolean);
        this.announce(sessionId, String(block.id), paths);
      } else if (block?.type === 'tool_result') {
        const id = String(block.tool_use_id);
        const paths = this.pending.get(sessionId)?.get(id);
        if (!paths) continue;
        this.pending.get(sessionId)!.delete(id);
        // A patch the user declined is not an error result, only a status.
        const refused = msg._codex?.status === 'declined' || msg._codex?.status === 'failed';
        if (block.is_error !== true && !refused) edited.push(...paths.map((p) => canonical(p, cwd)));
      }
    }
    if (edited.length) {
      let own = this.files.get(sessionId);
      if (!own) this.files.set(sessionId, (own = new Map()));
      for (const file of edited) own.set(file, Math.max(event.ts, own.get(file) ?? 0));
    }
    return edited;
  }

  isLoaded(sessionId: string): boolean {
    return this.loaded.has(sessionId);
  }

  /** Replay a stored transcript, once per session. */
  load(sessionId: string, events: TranscriptEvent[], cwd: string) {
    if (this.loaded.has(sessionId)) return;
    this.loaded.add(sessionId);
    for (const event of events) this.observe(sessionId, event, cwd);
  }

  filesOf(sessionId: string): ReadonlyMap<string, number> {
    return this.files.get(sessionId) ?? new Map();
  }

  forget(sessionId: string) {
    this.files.delete(sessionId);
    this.pending.delete(sessionId);
    this.loaded.delete(sessionId);
  }

  private announce(sessionId: string, toolUseId: string, paths: string[]) {
    let own = this.pending.get(sessionId);
    if (!own) this.pending.set(sessionId, (own = new Map()));
    own.set(toolUseId, paths);
  }
}

/** Absolute, with symlinked folders resolved the way git reports them (/tmp vs /private/tmp). */
function canonical(file: string, cwd: string): string {
  const abs = path.resolve(cwd, file);
  try {
    return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
  } catch {
    return abs;
  }
}
