import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Group, Stack, Text } from '@mantine/core';
import { IconLayoutGrid } from '@tabler/icons-react';
import {
  mentionKindMeta,
  mentionProviders,
  type MentionCandidate,
} from '../lib/mentions';

const DEBOUNCE_MS = 150;

/** `title`: what the menu calls it, where that is not the words it puts in the text. */
export type NamedCandidate = MentionCandidate & { title?: string };

/**
 * Debounced search across every {@link mentionProviders}. `query` null closes
 * the search (returns empty). A request-sequence guard drops stale responses so
 * fast typing never flashes an older result set.
 */
export function useMentionSearch(
  query: string | null,
  cwd: string,
  roots: string[],
): MentionCandidate[] {
  const [results, setResults] = useState<MentionCandidate[]>([]);
  const seqRef = useRef(0);
  // Callers derive `roots` per render, so the array identity churns even when the
  // roots don't; the joined string is what the effect can actually compare.
  const rootsKey = roots.join('\n');

  useEffect(() => {
    if (query === null) {
      setResults([]);
      return;
    }
    const seq = ++seqRef.current;
    const timer = setTimeout(async () => {
      const searchRoots = rootsKey.split('\n');
      const perProvider = await Promise.all(
        mentionProviders.map((p) => p.search(query, { cwd, roots: searchRoots }).catch(() => [])),
      );
      if (seq !== seqRef.current) return; // a newer query superseded this one
      setResults(perProvider.flat());
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, cwd, rootsKey]);

  return results;
}

/**
 * The mention popover's dropdown body: candidates grouped by kind, the active
 * row highlighted. Rendering only — keyboard/selection state lives in the composer.
 */
export function MentionDropdown({
  results,
  activeIndex,
  onSelect,
  picture,
  onBrowse,
}: {
  results: NamedCandidate[];
  activeIndex: number;
  onSelect: (candidate: MentionCandidate) => void;
  /** In place of the kind's icon. */
  picture?: (candidate: MentionCandidate) => ReactNode;
  /** A last row, always in sight: to all there is to choose from. Its index is the one after the results'. */
  onBrowse?: () => void;
}) {
  const activeRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces: newer browsers return a promise from it, which is no cleanup.
    activeRow.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);
  const browse = onBrowse && (
    <Group
      gap={6}
      wrap="nowrap"
      px={6}
      py={6}
      mt={2}
      role="button"
      style={{ cursor: 'pointer', borderTop: '1px solid var(--lines-hairline)', background: results.length > 0 && activeIndex === results.length ? 'var(--mantine-color-default-hover)' : undefined }}
      onMouseDown={(e) => {
        e.preventDefault();
        onBrowse();
      }}
    >
      <IconLayoutGrid size={14} style={{ flexShrink: 0 }} />
      <Text size="sm">Browse Assets…</Text>
    </Group>
  );
  if (results.length === 0) {
    return (
      <>
        <Text size="xs" c="dimmed" p="xs">
          No matches
        </Text>
        {browse}
      </>
    );
  }

  // Group rows by kind while keeping a flat index that matches keyboard nav.
  let flatIndex = -1;
  const kinds = [...new Set(results.map((r) => r.kind))];
  return (
    <>
    <Stack gap={2} mah={300} style={{ overflowY: 'auto', overscrollBehavior: 'contain' }}>
      {kinds.map((kind) => {
        const meta = mentionKindMeta[kind];
        const Icon = meta?.icon;
        const rows = results.filter((r) => r.kind === kind);
        return (
          <Box key={kind}>
            <Text size="10px" c="dimmed" fw={600} px={6} py={2} tt="uppercase">
              {meta?.label ?? kind}
            </Text>
            {rows.map((r) => {
              flatIndex++;
              const idx = flatIndex;
              const active = idx === activeIndex;
              return (
                <Group
                  key={`${r.kind}:${r.id}`}
                  ref={active ? activeRow : undefined}
                  gap={6}
                  wrap="nowrap"
                  px={6}
                  py={4}
                  style={{
                    cursor: 'pointer',
                    borderRadius: 'var(--mantine-radius-sm)',
                    background: active ? 'var(--mantine-color-default-hover)' : undefined,
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault(); // keep textarea focus
                    onSelect(r);
                  }}
                >
                  {picture?.(r) ?? (Icon && <Icon size={14} color={`var(--mantine-color-${meta.color}-6)`} style={{ flexShrink: 0 }} />)}
                  <Text size="sm" truncate style={{ flexShrink: r.title ? 1 : 0 }}>
                    {r.title ?? r.label}
                  </Text>
                  {r.detail && (
                    <Text size="xs" c="dimmed" lineClamp={1} style={{ minWidth: 0, flexShrink: r.title ? 0 : undefined }}>
                      {r.detail}
                    </Text>
                  )}
                </Group>
              );
            })}
          </Box>
        );
      })}
    </Stack>
    {browse}
    </>
  );
}
