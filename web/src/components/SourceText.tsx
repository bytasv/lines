import { useLayoutEffect, useMemo, useRef } from 'react';
import classes from './SourceText.module.css';

/**
 * A text file to read on a phone, where the editor is too much: its lines, numbered, scrolling
 * both ways, starting at `line`. Two blocks of text however long the file is, as a row for
 * each of its lines would be tens of thousands of elements.
 */
export function SourceText({ content, line }: { content: string; line?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const named = useRef<HTMLSpanElement>(null);
  const text = content.replace(/\r?\n$/, '');
  const count = useMemo(() => text.split('\n').length, [text]);
  const numbers = useMemo(() => Array.from({ length: count }, (_, i) => i + 1).join('\n'), [count]);
  const at = line && line <= count ? line : undefined;
  useLayoutEffect(() => {
    if (box.current && named.current) box.current.scrollTop = named.current.offsetTop - box.current.clientHeight / 2;
  }, [at]);
  return (
    <div ref={box} style={{ height: '100%', overflow: 'auto', overscrollBehavior: 'contain' }} data-testid="source-text">
      <div className={classes.source}>
        {at && <span ref={named} className={classes.named} style={{ top: `calc(4px + var(--line) * ${at - 1})` }} />}
        <pre className={classes.numbers} aria-hidden>
          {numbers}
        </pre>
        <pre>{text}</pre>
      </div>
    </div>
  );
}
