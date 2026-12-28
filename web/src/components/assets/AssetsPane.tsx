import { useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ActionIcon, Button, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowBackUp, IconDownload, IconLayoutGrid, IconStar, IconStarFilled, IconUpload } from '@tabler/icons-react';
import { fileOfAsset, type AssetInfo, type GenEventData, type GenJobInfo } from '@lines/shared';
import { assetAge, type AssetSort } from '../../lib/assets';
import { library, takeAsset, useAsset, useGenEnabled, useGenStore, viewAsset } from '../../lib/gen';
import { useNarrow } from '../../lib/layout';
import { attachedIn, EVERYTHING, kindsOf, modelsOf, ofSession, shownIn, type AssetsView } from '../../lib/sessionAssets';
import { useStore } from '../../store';
import { PaneColumn, PaneToggles } from '../PaneSplit';
import { PillSwitch } from '../PillSwitch';
import { QuietMenu } from '../QuietMenu';
import { assetDrag } from '../gen/AssetDrop';
import { KindGlyph } from '../gen/KindGlyph';
import { MakerMark } from '../gen/MakerMark';
import { AssetFace, genProgress, KindBadge, MakingFace, useTicking, Waveform } from '../gen/media';
import { useScrub } from '../gen/useScrub';
import { LibraryWait } from './AssetBrowser';
import { RunGlyph, RunHover, RunMenuItems, runWords } from './GoingRun';
import { AssetMenuItems, assetRef, isSort, LibraryTabRename, openLibraryTab, OpenItems, runningJobs, useKept } from './shared';
import { SortMenu } from './SortMenu';
import { TagFilter } from './Tags';
import { useRightClick } from './useRightClick';

export interface SessionAssets {
  /** In no order. */
  all: AssetInfo[];
  /** Still being made in it. */
  running: GenJobInfo[];
  /** The messages the attached ones came with, by asset. */
  attached: ReadonlyMap<string, number>;
}

/** A session's assets, as far as this browser has read its chat and the library. */
export function useSessionAssets(sessionId: string): SessionAssets {
  const enabled = useGenEnabled();
  const assets = useGenStore((s) => s.assets);
  const jobs = useGenStore((s) => s.jobs);
  const events = useStore((s) => s.transcripts[sessionId]);
  const attached = useMemo(() => attachedIn(enabled ? events : undefined), [enabled, events]);
  return useMemo(
    () => ({
      all: enabled ? ofSession(assets, sessionId, attached) : [],
      running: enabled ? runningJobs(jobs).filter((j) => j.sessionId === sessionId) : [],
      attached,
    }),
    [enabled, sessionId, assets, jobs, attached],
  );
}

/** The Assets switch: like Plan's and Design's, it ends the chat's title row, or is in the open pane's. */
export function AssetsToggle({ open, count, onClick }: { open: boolean; count: number; onClick: () => void }) {
  return (
    <Tooltip label={open ? 'Close the assets' : 'Open this session’s assets beside the chat'} withArrow openDelay={500}>
      <Button
        size="compact-xs"
        variant={open ? 'light' : 'subtle'}
        color={open ? undefined : 'gray'}
        c={open ? undefined : 'dimmed'}
        aria-pressed={open}
        leftSection={<IconLayoutGrid size={13} />}
        onClick={onClick}
      >
        Assets
        {count > 0 && <span className="lines-gen-count">{count}</span>}
      </Button>
    </Tooltip>
  );
}

function Tile({
  asset: a,
  lit,
  naming,
  onNamed,
  onMenu,
  onOpen,
  onShow,
}: {
  asset: AssetInfo;
  /** Its menu is open. */
  lit: boolean;
  naming: boolean;
  onNamed: () => void;
  onMenu: (e: MouseEvent) => void;
  onOpen: () => void;
  onShow: () => void;
}) {
  const face = useRef<HTMLDivElement>(null);
  const { scrubbing, layer } = useScrub(a, () => [face.current]);
  const chip = (label: string, icon: ReactNode, run: () => void) => (
    <Tooltip label={label} openDelay={300}>
      <UnstyledButton
        className="lines-gen-chip"
        data-square
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          run();
        }}
      >
        {icon}
      </UnstyledButton>
    </Tooltip>
  );
  return (
    <div
      ref={face}
      className="lines-gen-tile"
      role="button"
      tabIndex={0}
      aria-label={a.name}
      data-asset={a.id}
      data-scrubbing={scrubbing}
      data-menu-open={lit || undefined}
      data-show={lit || naming || undefined}
      {...(naming ? {} : assetDrag(a))}
      onContextMenu={onMenu}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen()}
    >
      {a.kind === 'audio' ? (
        <div className="lines-gen-thumb-sound">
          <Waveform peaks={a.peaks} bars={26} />
        </div>
      ) : (
        <AssetFace asset={a} />
      )}
      {layer}
      <KindBadge asset={a} />
      {a.starred && (
        <span className="lines-gen-tile-star">
          <IconStarFilled size={12} />
        </span>
      )}
      <div className="lines-gen-tile-shade">
        <div className="lines-gen-tile-top">
          {chip('Show in chat', <IconArrowBackUp size={13} />, onShow)}
          {chip(a.starred ? 'Unstar' : 'Star', a.starred ? <IconStarFilled size={12} /> : <IconStar size={13} />, () => void library.star(a.id))}
          {chip('Download', <IconDownload size={13} />, () => void library.download(a.id))}
        </div>
        <div className="lines-gen-pane-name">
          {naming ? <LibraryTabRename tabId={assetRef(a.id)} name={a.name} onDone={onNamed} /> : <span>{a.name}</span>}
          <span>{assetAge(a.createdAt)}</span>
        </div>
      </div>
    </div>
  );
}

function Making({ job, lit, onMenu, onShow }: { job: GenJobInfo; lit: boolean; onMenu: (e: MouseEvent) => void; onShow: () => void }) {
  const from = useAsset(job.draft.refs[0]?.id);
  const progress = job.state === 'running' ? genProgress(job.startedAt ?? job.createdAt, job.view.seconds) : 0;
  return (
    <RunHover job={job} disabled={lit}>
    <div className="lines-gen-tile" aria-label="Generating" data-menu-open={lit || undefined} onContextMenu={onMenu} onClick={onShow}>
      {job.view.kind === 'audio' ? (
        <div className="lines-gen-thumb-sound">
          <Waveform played={progress} bars={26} />
        </div>
      ) : (
        <MakingFace progress={progress} from={from} />
      )}
      <span className="lines-gen-tile-badge" data-stays>
        <RunGlyph job={job} size={11} />
        {runWords(job)}
      </span>
    </div>
    </RunHover>
  );
}

/** What each session's was last filtered by, while this window is open. */
const views = new Map<string, AssetsView>();

/** A session's assets beside its chat, four to a row, with what to show of them and in which order. */
export function AssetsPane({
  sessionId: id,
  assets: { all, running, attached },
  planToggle,
  designToggle,
  onClose,
}: {
  sessionId: string;
  assets: SessionAssets;
  planToggle?: ReactNode;
  designToggle?: ReactNode;
  onClose: () => void;
}) {
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const [sort, setSort] = useKept<AssetSort>('lines.sessionAssetSort', 'new', isSort);
  const [view, setView] = useState(() => views.get(id) ?? EVERYTHING);
  const look = (to: Partial<AssetsView>) => {
    const next = { ...view, ...to };
    views.set(id, next);
    setView(next);
  };
  useTicking(running.length > 0);

  // A filter shows once there is something to tell apart.
  const kinds = kindsOf(all, view);
  const byKind = kinds.length > 2 || view.kind !== 'all';
  const models = modelsOf(all, view);
  const byModel = models.length > 1 || view.model !== null;
  const byStar = view.starred || all.some((a) => a.starred);
  const byTag = all.some((a) => a.tags?.length);
  // They stand beside the switches where the pane is as wide as all of that takes, else in a row of their own.
  const sheet = useRef<HTMLDivElement>(null);
  const ownRow = useNarrow(
    sheet,
    230 + (planToggle ? 66 : 0) + (designToggle ? 80 : 0) + (byKind ? 16 + 54 * kinds.length : 0) + (byModel ? 80 : 0) + (byStar ? 28 : 0) + (byTag ? 34 : 0),
  );

  const shown = shownIn(all, view, sort);
  // Being made: with no star yet, and as the newest whatever the order.
  const making = view.starred || view.tags.length
    ? []
    : running.filter((j) => (view.kind === 'all' || j.view.kind === view.kind) && (view.model === null || j.draft.model === view.model));
  const among = shown.map((a) => a.id);

  const showInChat = (a: AssetInfo) => {
    const app = useStore.getState();
    app.setChatHidden(id, false);
    if (a.made?.session !== id) return app.jumpToTranscript(id, attached.get(a.id) ?? 0);
    const { jobId } = a.made;
    // One added from a link: to where the agent named it last. One it added itself is found by its id.
    const file = fileOfAsset(a)?.split('/').at(-1);
    const named = file && [...(app.transcripts[id] ?? [])].reverse().find((e) => e.kind === 'sdk' && (e.data as { type?: string }).type === 'assistant' && JSON.stringify(e.data).includes(file))?.seq;
    if (named) return app.jumpToTranscript(id, named);
    const at = app.transcripts[id]?.find((e) => e.kind === 'gen' && (e.data as GenEventData).jobId === jobId)?.seq;
    // One further back than what is loaded: the chat reads the rest, and finds it by its run.
    app.jumpToTranscript(id, at ?? 0, jobId);
  };

  const menu = useRightClick();
  const [naming, setNaming] = useState<string | null>(null);
  const assetMenu = (a: AssetInfo) => (e: MouseEvent) =>
    menu.open(
      e,
      a.id,
      <>
        <OpenItems onOpen={(how) => (how === 'preview' ? viewAsset(a.id, among) : openLibraryTab(assetRef(a.id), how))} />
        <Menu.Item leftSection={<IconArrowBackUp size={14} />} onClick={() => showInChat(a)}>
          Show in chat
        </Menu.Item>
        <AssetMenuItems asset={a} onUse={(asset, how) => takeAsset(id, asset, how)} onRename={() => setNaming(a.id)} />
      </>,
    );

  const makingTiles = making.flatMap((j) => {
    const show = () => useStore.getState().jumpToTranscript(id, 0, j.id);
    return Array.from({ length: j.view.count }, (_, i) => {
      const key = `${j.id}-${i}`;
      return <Making key={key} job={j} lit={menu.on === key} onMenu={(e) => menu.open(e, key, <RunMenuItems job={j} onShow={show} />)} onShow={show} />;
    });
  });

  const filters = (
    <div className="lines-gen-pane-bar" data-testid="assets-filters">
      {byKind && (
        <PillSwitch
          aria-label="Type"
          value={view.kind}
          onChange={(kind) => look({ kind })}
          items={kinds.map(({ value, label, count: n }) => ({
            value,
            'aria-label': label,
            tooltip: value === 'all' ? undefined : label,
            label: (
              <>
                {value === 'all' ? label : <KindGlyph kind={value} size={13} />}
                <span className="lines-gen-count">{n}</span>
              </>
            ),
          }))}
        />
      )}
      <div className="lines-gen-pane-more">
        {byModel && (
          <QuietMenu
            title="Made with"
            value={view.model ?? ''}
            onChange={(model) => look({ model: model || null })}
            position="bottom-end"
            display={<span className="lines-gen-pane-model">{models.find((m) => m.value === view.model)?.label ?? 'Any model'}</span>}
            options={[
              { value: '', label: 'Any model' },
              ...models.map((m) => ({ value: m.value, label: m.label, hint: String(m.count), icon: m.makerId ? <MakerMark id={m.makerId} name={m.maker} size={13} /> : <IconUpload size={13} /> })),
            ]}
          />
        )}
        {byStar && (
          <Tooltip label={view.starred ? 'Show the others too' : 'Only starred'} openDelay={400}>
            <ActionIcon variant={view.starred ? 'light' : 'subtle'} color="gray" size={26} aria-label="Only starred" aria-pressed={view.starred} onClick={() => look({ starred: !view.starred })}>
              {view.starred ? <IconStarFilled size={13} /> : <IconStar size={14} />}
            </ActionIcon>
          </Tooltip>
        )}
        <TagFilter assets={all} value={view.tags} onChange={(tags) => look({ tags })} />
        <SortMenu sort={sort} onChange={setSort} />
      </div>
    </div>
  );

  return (
    <PaneColumn
      sessionId={id}
      controls={
        <>
          <PaneToggles>
            {planToggle}
            <AssetsToggle open count={all.length} onClick={onClose} />
            {designToggle}
          </PaneToggles>
          {!ownRow && filters}
        </>
      }
    >
      <div ref={sheet} className="lines-gen-pane" data-testid="assets-pane">
        {ownRow && filters}
        <div className="lines-gen-pane-scroll">
          {!loaded ? (
            <LibraryWait error={error} />
          ) : shown.length + making.length > 0 ? (
            <div className="lines-gen-pane-grid">
              {sort !== 'old' && makingTiles}
              {shown.map((a) => (
                <Tile
                  key={a.id}
                  asset={a}
                  lit={menu.on === a.id}
                  naming={naming === a.id}
                  onNamed={() => setNaming(null)}
                  onMenu={assetMenu(a)}
                  onOpen={() => viewAsset(a.id, among)}
                  onShow={() => showInChat(a)}
                />
              ))}
              {sort === 'old' && makingTiles}
            </div>
          ) : (
            <div className="lines-gen-pane-none">
              <Text size="sm" c="dimmed">
                {all.length ? 'Nothing matches' : 'What is made in this session shows here'}
              </Text>
              {all.length > 0 && (
                <Button size="compact-xs" variant="default" onClick={() => look(EVERYTHING)}>
                  Show all {all.length}
                </Button>
              )}
            </div>
          )}
        </div>
        {menu.node}
      </div>
    </PaneColumn>
  );
}
