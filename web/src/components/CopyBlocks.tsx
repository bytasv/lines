import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Tooltip, UnstyledButton } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCheck, IconCopy, IconMessage } from '@tabler/icons-react';
import composer from './Composer.module.css';
import styles from './CopyBlocks.module.css';

const NAMES: Record<string, string> = {
  BLOCKQUOTE: 'quote',
  TABLE: 'table',
  PRE: 'code',
};

interface Pointed {
  el: Element;
  name: string;
  text: string;
  top: number;
  height: number;
}

/** The code, quote or table under the pointer, with the part of the reply it was written as. */
function pointedAt(host: HTMLElement, target: Element, source: string): Pointed | null {
  let el: Element | null = target.closest('[data-src]');
  // A wide table's frame is not the table.
  if (!el) el = target.closest('.md-table-wrap')?.querySelector(':scope > [data-src]') ?? null;
  if (!el || !host.contains(el)) return null;
  const [start, end] = (el.getAttribute('data-src') ?? '').split('-').map(Number);
  // In a list, the lines after its first stand under the item's indent.
  const indent = ' '.repeat(start - source.lastIndexOf('\n', start - 1) - 1);
  // Code goes without its fences.
  const text =
    el.tagName === 'PRE' ? (el.textContent ?? '').replace(/\n$/, '') : source.slice(start, end).replaceAll(`\n${indent}`, '\n');
  const box = (el.closest('.md-table-wrap') ?? el).getBoundingClientRect();
  const within = host.getBoundingClientRect();
  // The Kubi canvas scales what is on it.
  const scale = within.width / host.offsetWidth || 1;
  return {
    el,
    name: NAMES[el.tagName] ?? 'part',
    text,
    top: (box.top - within.top) / scale,
    height: box.height / scale,
  };
}

function CopyButton({ text, label, icon }: { text: string; label: string; icon: ReactNode }) {
  const { copied, copy } = useClipboard({ timeout: 1500 });
  return (
    <Tooltip label={copied ? 'Copied' : label} withArrow openDelay={300}>
      <UnstyledButton className={styles.button} aria-label={copied ? 'Copied' : label} onClick={() => copy(text)}>
        {copied ? <IconCheck size={14} /> : icon}
      </UnstyledButton>
    </Tooltip>
  );
}

/**
 * Copy on hover, for what stands apart from the text: the code, quote or table pointed at
 * lights up, and a small bar on it copies that or the whole reply. The light and the bar are laid over the text, never into it, so
 * nothing moves and no block is made again.
 */
export function CopyBlocks({ source, reply, children }: { source: string; reply: string; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  useEffect(() => setPointed(null), [source]);

  const onPointerOver = (e: PointerEvent) => {
    const target = e.target as Element;
    // A finger has no hover, and a held button is a selection being made.
    if (e.pointerType !== 'mouse' || e.buttons !== 0 || !host.current || target.closest('[data-copy-bar]')) return;
    const next = pointedAt(host.current, target, source);
    if (next?.el !== pointed?.el) setPointed(next);
  };

  return (
    <div
      ref={host}
      className={styles.host}
      onPointerOver={onPointerOver}
      onPointerDown={(e) => !(e.target as Element).closest('[data-copy-bar]') && setPointed(null)}
      onPointerLeave={() => setPointed(null)}
    >
      {pointed && <div className={styles.light} style={{ top: pointed.top - 5, height: pointed.height + 10 }} aria-hidden />}
      {children}
      {pointed && (
        // Keyed by the block: "Copied" is about the one that was.
        <div key={pointed.top} className={`${composer.palette} ${styles.bar}`} style={{ top: pointed.top - 3 }} data-copy-bar>
          <CopyButton text={pointed.text} label={`Copy ${pointed.name}`} icon={<IconCopy size={13} />} />
          <CopyButton text={reply} label="Copy reply" icon={<IconMessage size={14} />} />
        </div>
      )}
    </div>
  );
}
