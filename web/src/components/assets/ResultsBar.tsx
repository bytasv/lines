import { Button, Text } from '@mantine/core';
import { IconTag } from '@tabler/icons-react';
import type { AssetInfo } from '@lines/shared';
import { tagPlace } from '../../lib/assets';
import { library, useGenStore } from '../../lib/gen';
import { folderRef, type OpenLibraryTab } from './shared';
import { TagPicker } from './TagPicker';

/** The tag being given to what is found, while it is one there still is. */
export const useAdding = () => useGenStore((s) => s.tags.find((t) => t.id === s.adding));

const number = (n: number) => n.toLocaleString('en');
const results = (n: number) => (n === 1 ? '1 result' : `${number(n)} results`);

/**
 * Over what a search or a filter found: tags all of it at once, or what is picked of it. From
 * a tag's own side it is that one tag that is given, search after search, until it is done.
 * `narrowed`: something is searched, filtered or picked. With nothing of it, all of the
 * library would be tagged by one press.
 */
export function ResultsBar({ found, picked, narrowed, onOpen, adds }: { found: AssetInfo[]; picked: AssetInfo[]; narrowed: boolean; onOpen: OpenLibraryTab; /** Whether what is found here can be given to a tag: not in a tag's own tab. */ adds: boolean }) {
  const adding = useAdding();
  const all = picked.length ? picked : found;
  if (adding && adds) {
    const without = narrowed ? all.filter((a) => !a.tags?.includes(adding.name)) : [];
    const have = all.length - without.length;
    return (
      <div className="lines-gen-results" data-testid="results-bar">
        <Text fz={12.5} style={{ flex: 'none' }}>
          Adding to
        </Text>
        <span className="lines-tag" data-plain>
          {adding.name}
        </span>
        <Text fz={12.5} c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
          {!narrowed ? 'Search, filter or select what should have it' : `${picked.length ? `${number(picked.length)} selected` : results(found.length)}${have ? `, ${number(have)} ${have === 1 ? 'has' : 'have'} it` : ''}`}
        </Text>
        <Button size="compact-sm" disabled={!without.length} onClick={() => void library.tagAll(without.map((a) => a.id), adding.name, true)}>
          {without.length ? `Add to ${number(without.length)}` : 'Add'}
        </Button>
        <Button
          size="compact-sm"
          variant="default"
          onClick={() => {
            useGenStore.setState({ adding: null, picked: null });
            onOpen(folderRef(tagPlace(adding)));
          }}
        >
          Done
        </Button>
      </div>
    );
  }
  if (!narrowed || !all.length) return null;
  return (
    <div className="lines-gen-results" data-testid="results-bar">
      <Text fz={12.5} c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
        {picked.length ? `${number(picked.length)} of ${number(found.length)} selected` : results(found.length)}
      </Text>
      <TagPicker ids={all.map((a) => a.id)}>
        {(open, toggle) => (
          <Button size="compact-sm" variant="default" leftSection={<IconTag size={13} />} aria-expanded={open} onClick={toggle}>
            {picked.length ? `Tag ${number(picked.length)} selected` : all.length === 1 ? 'Tag it' : `Tag all ${number(all.length)}`}
          </Button>
        )}
      </TagPicker>
    </div>
  );
}
