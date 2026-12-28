import { useState } from 'react';
import { cleanTag, type TagInfo } from '@lines/shared';
import { library, useGenStore } from '../../lib/gen';

/** A tag's name being typed. One that is another tag's says so, and is not saved. */
export function TagName({ tag, onDone }: { tag: TagInfo; onDone: () => void }) {
  const tags = useGenStore((s) => s.tags);
  const [text, setText] = useState(tag.name);
  const name = cleanTag(text);
  const taken = name !== tag.name && tags.some((t) => t.name === name);
  return (
    <span className="lines-tag-naming" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input
        autoFocus
        value={text}
        aria-label={`New name for ${tag.name}`}
        aria-invalid={taken || undefined}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={onDone}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onDone();
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || taken) return;
          if (name && name !== tag.name) void library.renameTag(tag, name);
          onDone();
        }}
      />
      {taken && <span>Already a tag</span>}
    </span>
  );
}
