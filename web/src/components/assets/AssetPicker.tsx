import { useMemo, useState, type ReactNode } from 'react';
import { Button, Modal, Text, UnstyledButton } from '@mantine/core';
import { IconCheck, IconSearch, IconUpload } from '@tabler/icons-react';
import { ASSET_KIND_LABEL, ASSET_KINDS, type AssetInfo, type AssetKind } from '@lines/shared';
import { folderPath, hasTags, inPlace, matchesQuery } from '../../lib/assets';
import { pickUpload, useGenStore } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import { useIsPhone } from '../../lib/layout';
import composer from '../Composer.module.css';
import { AssetFace, KindBadge, Waveform } from '../gen/media';
import { kindPills } from '../gen/KindGlyph';
import { PillSwitch } from '../PillSwitch';
import { QuietMenu } from '../QuietMenu';
import { useFolderChoices } from './shared';
import { TagFilter } from './Tags';

/** What is asked of the library: some of its assets, to go into a prompt or a message. */
export interface AssetAsk {
  accepts: (a: AssetInfo) => boolean;
  /** No more than this many. */
  max?: number;
  /** Left out: they have been taken already. */
  taken?: ReadonlySet<string>;
  /** In the order they were picked; none when it was closed. */
  onDone: (assets: AssetInfo[]) => void;
}

function Picking({ ask, onClose }: { ask: AssetAsk; onClose: (picked: AssetInfo[]) => void }) {
  const { accepts, max = Infinity, taken } = ask;
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const choices = useFolderChoices();
  const phone = useIsPhone();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<AssetKind | 'all'>('all');
  const [place, setPlace] = useState('all');
  const [tags, setTags] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const offered = useMemo(() => assets.filter((a) => accepts(a) && !taken?.has(a.id)), [assets, accepts, taken]);
  const kinds = ASSET_KINDS.filter((k) => offered.some((a) => a.kind === k));
  const within = inPlace(place, folders);
  const shown = offered.filter((a) => (kind === 'all' || a.kind === kind) && within(a) && hasTags(a, tags) && matchesQuery(a, query)).sort((a, b) => b.createdAt - a.createdAt);
  // With room for one, another takes its place.
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : max === 1 ? [id] : now.length < max ? [...now, id] : now));
  const done = (ids: string[]) => onClose(ids.flatMap((id) => assets.find((a) => a.id === id) ?? []));
  return (
    <div className={`${composer.palette} lines-gen-choose`} data-testid="asset-picker">
      <div className="lines-gen-choose-bar">
        <label className="lines-search-field">
          <IconSearch size={13} style={{ flex: '0 0 auto' }} />
          <input
            data-autofocus={!phone || undefined}
            value={query}
            placeholder="Search assets"
            aria-label="Search assets"
            spellCheck={false}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && picked.length) done(picked);
            }}
          />
        </label>
        {kinds.length > 1 && (
          <PillSwitch aria-label="Type" value={kind} onChange={setKind} items={kindPills([{ value: 'all' as const, label: 'All' }, ...kinds.map((k) => ({ value: k, label: phone ? '' : ASSET_KIND_LABEL[k] }))])} />
        )}
        <TagFilter assets={offered} value={tags} onChange={setTags} />
        <QuietMenu
          title="Folder"
          value={place}
          onChange={setPlace}
          position="bottom-end"
          options={[
            { value: 'all', label: 'All folders' },
            { value: 'starred', label: 'Starred' },
            { value: 'uploads', label: 'Uploads' },
            ...[...choices.own, ...choices.made].map((f) => ({ value: f.id, label: folderPath(folders, f.id) })),
          ]}
        />
      </div>
      <div className="lines-gen-choose-list">
        {shown.map((a) => {
          const on = picked.includes(a.id);
          return (
            <UnstyledButton key={a.id} className="lines-gen-choose-item" aria-label={a.name} aria-pressed={on} aria-disabled={!on && max > 1 && picked.length >= max} onClick={() => toggle(a.id)} onDoubleClick={() => done(on || picked.length < max ? [...new Set([...picked, a.id])] : picked)}>
              <span className="lines-gen-tile lines-gen-choose-face">
                {a.kind === 'audio' ? (
                  <span className="lines-gen-thumb-sound">
                    <Waveform peaks={a.peaks} bars={22} />
                  </span>
                ) : (
                  <AssetFace asset={a} />
                )}
                <KindBadge asset={a} />
                {on && (
                  <span className="lines-gen-choose-on">
                    <IconCheck size={13} stroke={2.6} />
                  </span>
                )}
              </span>
              <span className="lines-gen-asset-name">{a.name}</span>
            </UnstyledButton>
          );
        })}
        {!shown.length && (
          <Text size="sm" c="dimmed" ta="center" py={60} style={{ gridColumn: '1 / -1' }}>
            {offered.length ? 'Nothing matches.' : 'Nothing in Assets to choose from yet.'}
          </Text>
        )}
      </div>
      <div className="lines-gen-choose-foot">
        {canUpload() && (
          <Button
            size="xs"
            variant="subtle"
            color="gray"
            leftSection={<IconUpload size={13} />}
            onClick={() => pickUpload(null, undefined, (made) => setPicked((now) => (max === 1 ? made.filter(accepts).slice(0, 1).map((a) => a.id) : [...now, ...made.filter(accepts).map((a) => a.id)].slice(0, max))))}
          >
            Upload
          </Button>
        )}
        <Text size="xs" c="dimmed" style={{ flex: 1 }}>
          {max > 1 && max < Infinity ? `${picked.length} of up to ${max}` : ''}
        </Text>
        <Button size="xs" variant="default" onClick={() => onClose([])}>
          Cancel
        </Button>
        <Button size="xs" disabled={!picked.length} onClick={() => done(picked)}>
          {picked.length > 1 ? `Attach ${picked.length}` : 'Attach'}
        </Button>
      </div>
    </div>
  );
}

/** The library to choose from, over everything. `node` goes anywhere in what asks. */
export function useAssetPicker(): { ask: (ask: AssetAsk) => void; node: ReactNode } {
  const [ask, setAsk] = useState<AssetAsk | null>(null);
  const phone = useIsPhone();
  const close = (picked: AssetInfo[]) => {
    setAsk(null);
    ask?.onDone(picked);
  };
  return {
    ask: setAsk,
    node: (
      // Its keys and clicks are not the composer's: React has them go up through here.
      <div style={{ display: 'contents' }} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()}>
        <Modal opened={!!ask} onClose={() => close([])} title="Choose from Assets" size={820} fullScreen={phone} centered>
          {ask && <Picking ask={ask} onClose={close} />}
        </Modal>
      </div>
    ),
  };
}
