/** Attachments of a chat message, named in its text with @. Pure, tested in server/src/attachedMentions.test.ts. */
import type { MentionRange, PromptAttachment } from '@lines/shared';

type Named = Pick<PromptAttachment, 'name' | 'mediaType' | 'asset'>;

/** Which one it is: two pasted pictures may have the same name. */
export const attachedId = (all: readonly Named[], i: number): string => all[i].asset ?? `${all[i].name}#${all.slice(0, i).filter((a) => a.name === all[i].name).length}`;

/**
 * The words the agent has for each named attachment, as the message goes out: a picture
 * comes to it without a name, so by which of them it is.
 */
export function withAttachedWords<R extends Pick<MentionRange, 'kind' | 'id' | 'label' | 'expansion'>>(ranges: readonly R[], attachments: readonly Named[]): R[] {
  const ids = attachments.map((_, i) => attachedId(attachments, i));
  return ranges.map((r) => {
    if (r.kind !== 'attached' && r.kind !== 'asset') return r;
    const i = ids.indexOf(r.id);
    if (i >= 0) return { ...r, expansion: `- "${r.label}": attachment ${i + 1} of ${attachments.length} with this message (${attachments[i].mediaType})${attachments[i].asset ? `, asset ${attachments[i].asset}` : ''}` };
    return r.kind === 'asset' ? r : { ...r, expansion: `- "${r.label}": a file that is not attached any more` };
  });
}
