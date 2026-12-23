import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Button, Group, Switch, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconPhoto, IconPhotoEdit, IconPlayerPlayFilled, IconRotate, IconX } from '@tabler/icons-react';
import { App } from '../../../web/src/App';
import { AskHeader, askStyles } from '../../../web/src/components/AskCard';
import styles from '../../../web/src/components/Composer.module.css';
import { useStore as appStore } from '../../../web/src/store';
import { askStore } from '../../asks';
import { SESSION_IDLE, SESSION_RUNNING } from '../../fixtures';
import { StoreOverrides } from '../../mocks/store';
import { Scene } from './art';
import { folderPath, formatDuration, modelById, usd, type Kind } from './catalog';
import { GEN_SESSION, GEN_SESSION_ID, createEngine, titleFor, workflowAt, type Engine, type EngineState, type Entry } from './engine';
import { ComposerTabs, GenCard, SAMPLE_PROMPT, TABS_CSS, configFor, useGen, widthStyle, type Config, type Gen, type Tab } from './GenComposer';
import { Library } from './Library';
import { RUN_CSS, RunCard, usePlayer, type Asset, type RunActions } from './RunCard';

/*
 * Gen AI proposal (design only): the whole flow in one place. This is the real
 * app (`App`, with its sidebar, transcript and composer) reading a session this
 * file drives, with the new parts grafted where they would live: tabs on the
 * composer, cards in the transcript, Assets in the rail. The agent, the jobs
 * and the pictures behind it are played by ./engine.
 */

/** A host element kept at a place inside the app's DOM, for a new part to render into. */
function useGraft(root: RefObject<HTMLElement | null>, className: string, at: (root: HTMLElement, host: HTMLElement) => { parent: Element; before: Element | null } | null) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = className;
    return el;
  });
  const where = useRef(at);
  where.current = at;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const spot = where.current(el, host);
      if (!spot) host.remove();
      else if (host.parentElement !== spot.parent || host.nextElementSibling !== spot.before) spot.parent.insertBefore(host, spot.before);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(el, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      host.remove();
    };
  }, [root, host]);
  return host;
}

const after = (el: Element, host: Element) => (el.nextElementSibling === host ? host.nextElementSibling : el.nextElementSibling);

const FLOW_CSS = `
.gx-flow[data-gx-tab='gen'] [data-testid='composer'] > [class*='Composer_wrap'] { display: none; }
/* The shell's side column is a browser tall (100dvh); here it is the window's height. */
.gx-flow .lines-shell-navbar { height: 100% !important; }
.gx-graft-composer { align-self: stretch; margin-inline: -2px; position: relative; z-index: 1; }
.gx-graft-row { display: block; }
.gx-graft-over { position: absolute; inset: 0; z-index: 20; background: var(--lines-card); }
.gx-graft-over:empty { display: none; }
.gx-guide { display: flex; align-items: center; gap: 6px; height: 34px; margin-bottom: 12px; font-size: 12px; }
.gx-guide-label { color: var(--mantine-color-dimmed); margin-right: 4px; white-space: nowrap; }
.gx-guide .gx-try { height: 28px; padding: 0 11px; border-radius: 7px; border: 1px solid var(--mantine-color-default-border); font-size: 12px; line-height: 16px; color: var(--mantine-color-text); white-space: nowrap; transition: background 100ms ease; }
.gx-guide .gx-try:hover:not(:disabled) { background: var(--lines-hover); }
.gx-guide .gx-try:disabled { opacity: 0.4; cursor: not-allowed; }
.gx-lightbox { position: absolute; inset: 0; z-index: 30; display: grid; grid-template-rows: 1fr auto; background: rgba(12,12,12,0.92); backdrop-filter: blur(24px); }
.gx-lightbox-stage { display: flex; align-items: center; justify-content: center; min-height: 0; padding: 40px 48px 16px; cursor: zoom-out; }
.gx-rail-badge { position: absolute; top: 1px; right: 0; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: var(--mantine-color-blue-6); color: #fff; font-size: 9px; font-weight: 700; line-height: 14px; text-align: center; font-variant-numeric: tabular-nums; pointer-events: none; }
`;

/** The agent's card: the same composer card, filled in, waiting for a yes. Its heading is the ask cards' own. */
function ProposalView({
  gen,
  title,
  also,
  onGenerate,
  onDismiss,
  ...assets
}: {
  gen: Gen;
  title: string;
  /** Other models worth trying; one click switches the card to it. */
  also: string[];
  onGenerate?: () => void;
  onDismiss: () => void;
} & Pick<ComponentProps<typeof GenCard>, 'library' | 'folders' | 'onOpenAssets'>) {
  return (
    <GenCard
      gen={gen}
      {...assets}
      onGenerate={onGenerate}
      header={
        <div className={askStyles.card} style={{ margin: 0 }}>
          <AskHeader
            mark="none"
            title={title}
            aside={
              also.length ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 2, marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                  Also good
                  {also.map((id) => (
                    <UnstyledButton key={id} className={askStyles.asideButton} style={{ marginLeft: 0 }} onClick={() => gen.chooseModel(id)}>
                      {modelById(id).name}
                    </UnstyledButton>
                  ))}
                </span>
              ) : undefined
            }
          />
        </div>
      }
      trailing={
        <UnstyledButton className={styles.picker} onClick={onDismiss}>
          Dismiss
        </UnstyledButton>
      }
    />
  );
}

function ProposalCard({
  entry,
  engine,
  state,
  onOpenAssets,
}: {
  entry: Extract<Entry, { type: 'proposal' }>;
  engine: Engine;
  state: EngineState;
  onOpenAssets: () => void;
}) {
  const gen = useGen(entry.config);
  if (entry.state !== 'open') {
    return (
      <Text size="xs" c="dimmed">
        {entry.title} on {gen.model.name} · {entry.state === 'dismissed' ? 'dismissed' : 'replaced by your reply'}
      </Text>
    );
  }
  return (
    <div className={`${styles.palette} gx-enter`} data-testid="proposal-card" style={{ marginInline: -2 }}>
      <ProposalView
        gen={gen}
        title={entry.title}
        also={[entry.config.modelId, ...entry.also].filter((id) => id !== gen.model.id).slice(0, 2)}
        library={pictures(state.assets)}
        folders={state.folders}
        onOpenAssets={onOpenAssets}
        onGenerate={() => engine.approve(entry.id, gen.config)}
        onDismiss={() => engine.dismiss(entry.id)}
      />
    </div>
  );
}

/** The agent's card on its own, outside a session. Dismissed, it comes back after a moment. */
export function GenProposalCard({ model = 'flux-2-pro', width }: { model?: string; width?: number }) {
  const first = useMemo(() => {
    const config = configFor(model);
    return modelById(model).params.some((p) => p.concept === 'count') ? configFor(model, { values: { count: '2' } }) : config;
  }, [model]);
  const gen = useGen(first);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!dismissed) return;
    const t = setTimeout(() => setDismissed(false), 1600);
    return () => clearTimeout(t);
  }, [dismissed]);
  const title = titleFor(gen.config);
  return (
    <div className={styles.palette} style={widthStyle(width)}>
      {dismissed ? (
        <Text size="xs" c="dimmed">
          {title} on {gen.model.name} · dismissed
        </Text>
      ) : (
        <ProposalView
          gen={gen}
          title={title}
          also={['flux-2-pro', 'nano-banana-2', 'gpt-image-1-5'].filter((id) => id !== gen.model.id && modelById(id).kind === gen.model.kind).slice(0, 2)}
          onDismiss={() => setDismissed(true)}
        />
      )}
    </div>
  );
}

const pictures = (assets: Asset[]) => assets.filter((a) => a.kind === 'image').map((a) => ({ id: a.id, name: a.name, art: a.art }));

/** One entry, kept right after its row in the transcript. */
function EntryRow({ root, row: key, children }: { root: RefObject<HTMLElement | null>; row: string; children: ReactNode }) {
  const host = useGraft(root, 'gx-graft-row', (el, me) => {
    const row = el.querySelector(`[data-item-key="${key}"]`);
    return row?.parentElement ? { parent: row.parentElement, before: after(row, me) } : null;
  });
  return createPortal(children, host);
}

function Lightbox({ asset, onClose, actions, state }: { asset: Asset; onClose: () => void; actions: RunActions; state: EngineState }) {
  const player = usePlayer(asset.seconds ?? 1);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  const go = (how: 'reference' | 'edit' | 'animate') => {
    onClose();
    actions.use(asset, how);
  };
  return (
    <div
      ref={root}
      className="gx-lightbox"
      role="dialog"
      aria-label={asset.name}
      tabIndex={-1}
      style={{ outline: 'none' }}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
    >
      <div className="gx-lightbox-stage" onClick={onClose}>
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (asset.kind === 'video') player.toggle();
          }}
          style={{ position: 'relative', aspectRatio: String(asset.ratio), maxWidth: '100%', maxHeight: '100%', width: asset.ratio >= 1.2 ? '100%' : undefined, height: asset.ratio < 1.2 ? '100%' : undefined, borderRadius: 10, overflow: 'hidden', cursor: 'default' }}
        >
          <Scene art={asset.art} moving={player.playing} />
          {asset.kind === 'video' && !player.playing && (
            <span className="gx-play">
              <IconPlayerPlayFilled size={18} />
            </span>
          )}
          {asset.kind === 'video' && (
            <span className="gx-bar">
              <span style={{ width: `${(player.at / (asset.seconds ?? 1)) * 100}%` }} />
            </span>
          )}
        </div>
      </div>
      <Group justify="space-between" wrap="nowrap" px="md" py="sm" gap="md">
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={600}>
            {asset.name}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {[asset.config && modelById(asset.config.modelId).name, asset.seconds && formatDuration(asset.seconds), asset.cost && usd(asset.cost), folderPath(state.folders, asset.folder)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </div>
        <Group gap={6} wrap="nowrap">
          <Button size="xs" variant="default" leftSection={<IconPhoto size={13} />} onClick={() => go('reference')}>
            {asset.kind === 'video' ? 'Use a frame' : 'Use as reference'}
          </Button>
          {asset.kind === 'image' && (
            <>
              <Button size="xs" variant="default" leftSection={<IconPhotoEdit size={13} />} onClick={() => go('edit')}>
                Edit
              </Button>
              <Button size="xs" variant="default" leftSection={<IconPlayerPlayFilled size={11} />} onClick={() => go('animate')}>
                Animate
              </Button>
            </>
          )}
          {asset.config && (
            <Button
              size="xs"
              variant="default"
              leftSection={<IconAdjustmentsHorizontal size={13} />}
              onClick={() => {
                onClose();
                actions.edit(asset.config!);
              }}
            >
              Reuse settings
            </Button>
          )}
          <ActionIcon variant="subtle" color="gray" aria-label="Close" onClick={onClose}>
            <IconX size={16} />
          </ActionIcon>
        </Group>
      </Group>
    </div>
  );
}

/** Replies to an open proposal, by what it would make: label and message. */
const CHANGES: Record<Kind, [string, string, boolean][]> = {
  image: [
    ['Four instead, square', 'Give me four of them, square', true],
    ['Use Nano Banana', 'Use Nano Banana 2 instead', true],
  ],
  edit: [
    ['Two versions', 'Give me two versions', true],
    ['Use Flux Kontext', 'Use Flux Kontext Pro instead', true],
  ],
  video: [
    ['Make it vertical', 'Make it vertical, for a story', true],
    ['Use Kling', 'Use Kling 2.6 instead', true],
  ],
  audio: [
    ['A minute long', 'Make it a minute long', true],
    ['Use Stable Audio', 'Use Stable Audio 2.5 instead', true],
  ],
};

/** Outside the app window: ways to move the story along without typing. */
function Guide({ state, onAsk, onReset, onFail }: { state: EngineState; onAsk: (text: string) => void; onReset: () => void; onFail: (on: boolean) => void }) {
  const busy = state.status === 'running';
  const has = state.entries.some((e) => e.type === 'run' && e.run.state === 'done' && modelById(e.run.config.modelId).kind === 'image');
  const open = state.entries.find((e) => e.type === 'proposal' && e.state === 'open');
  const tries: [string, string, boolean][] = open
    ? [['Make it cheaper', 'Can we do it cheaper?', true], ...CHANGES[modelById(open.type === 'proposal' ? open.config.modelId : '').kind]]
    : [
        ['Ask for two hero pictures', 'Give me two options for the hero: the Lines app on a desk, soft morning light', true],
        ['Ask for a clip of the second', 'Turn the second one into a short clip for the top of the page', has],
        ['Ask to make it evening', 'Make the second one evening, with only the screen lighting the desk', has],
        ['Ask for music', 'Add some calm music under it', true],
      ];
  return (
    <div className="gx-guide">
      <span className="gx-guide-label">Say to the agent</span>
      {tries.map(([label, text, on]) => (
        <UnstyledButton key={label} className="gx-try" disabled={busy || !on} onClick={() => onAsk(text)}>
          {label}
        </UnstyledButton>
      ))}
      <span className="gx-guide-label" style={{ marginLeft: 8 }}>
        or type in the chat, or open the Gen AI tab
      </span>
      <div style={{ flex: 1 }} />
      <Switch size="xs" label="Next run fails" checked={state.failNext} onChange={(e) => onFail(e.currentTarget.checked)} mr={10} />
      <UnstyledButton className="gx-try" onClick={onReset} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <IconRotate size={13} />
        Start over
      </UnstyledButton>
    </div>
  );
}

export type FlowStart = 'chat' | 'gen' | 'assets';

export function GenFlow({ start = 'chat', width = 1440, height = 900 }: { start?: FlowStart; width?: number; height?: number }) {
  const [engine] = useState(createEngine);
  const state = useSyncExternalStore(engine.subscribe, engine.get);
  useEffect(() => engine.dispose, [engine]);

  const [tab, setTab] = useState<Tab>(start === 'gen' ? 'gen' : 'chat');
  const [assetsOpen, setAssetsOpen] = useState(start === 'assets');
  const [selected, setSelected] = useState<string | null>(start === 'assets' ? 'as-road' : null);
  const [viewing, setViewing] = useState<string | null>(null);
  const first = useMemo(() => configFor('nano-banana-2', { prompt: SAMPLE_PROMPT.image }), []);
  const gen = useGen(first);

  // The app reads this session from its store, for this island only. What its
  // own pickers write (model, effort, mode) goes to the real store: lay it over.
  const stored = useSyncExternalStore(appStore.subscribe, () => appStore.getState().sessions[GEN_SESSION_ID]);
  const session = useMemo(
    () => ({
      ...GEN_SESSION,
      ...stored,
      status: state.status,
      workflow: workflowAt(state.step, state.status === 'waiting-approval', state.stepCosts),
      turnStartedAt: state.turnStartedAt,
      pendingPermissionTool: state.status === 'waiting-permission' ? 'gen_propose' : undefined,
      totalCostUsd: state.agentCost + state.genCost,
      lastCostUsd: 0.02,
    }),
    [stored, state.status, state.step, state.stepCosts, state.turnStartedAt, state.agentCost, state.genCost],
  );
  const store = useMemo(
    () => ({
      ...askStore(session, state.events),
      activeFileTab: null,
      sessionTabs: [{ id: session.id }, { id: SESSION_IDLE.id }, { id: SESSION_RUNNING.id }],
    }),
    [session, state.events],
  );

  // The other side of the real chat composer (mocks/ws).
  useEffect(() => {
    const hear = (e: Event) => {
      const msg = (e as CustomEvent<{ type: string; sessionId?: string; text?: string }>).detail;
      if (msg.sessionId !== GEN_SESSION_ID) return;
      if (msg.type === 'prompt' && msg.text) engine.ask(msg.text);
      if (msg.type === 'interrupt') engine.stop();
      if (msg.type === 'workflowApprove') engine.nextStep();
    };
    window.addEventListener('kubi:sent', hear);
    return () => window.removeEventListener('kubi:sent', hear);
  }, [engine]);

  const root = useRef<HTMLDivElement>(null);
  const composerHost = useGraft(root, `${styles.palette} gx-graft-composer`, (el) => {
    const wrap = el.querySelector("[data-testid='composer'] > [class*='Composer_wrap']");
    return wrap?.parentElement ? { parent: wrap.parentElement, before: wrap } : null;
  });
  const railHost = useGraft(root, 'gx-graft-rail', (el, me) => {
    const stack = el.querySelector('.lines-rail')?.lastElementChild;
    if (!stack) return null;
    const head = stack.firstElementChild;
    return { parent: stack, before: head === me ? me.nextElementSibling : head };
  });
  const overHost = useGraft(root, `${styles.palette} gx-graft-over`, (el) => {
    const card = el.querySelector('#lines-session-card');
    return card ? { parent: card, before: null } : null;
  });

  // Keep the newest row in view as cards arrive and grow.
  const rows = `${state.events.length}|${state.entries.map((e) => (e.type === 'run' ? e.run.state : e.state)).join()}`;
  useEffect(() => {
    const down = () => {
      const view = root.current?.querySelector('.lines-transcript-viewport');
      view?.scrollTo({ top: view.scrollHeight, behavior: 'smooth' });
    };
    const timers = [60, 320].map((ms) => setTimeout(down, ms));
    return () => timers.forEach(clearTimeout);
  }, [rows, tab]);

  const toGen = useCallback((config?: Config) => {
    if (config) gen.load(config);
    setAssetsOpen(false);
    setTab('gen');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const actions: RunActions = {
    cancel: engine.cancel,
    again: (run) => engine.generate(run.config),
    edit: toGen,
    star: engine.star,
    view: setViewing,
    openAsset: (id) => {
      setSelected(id);
      setAssetsOpen(true);
    },
    use: (asset, how) => {
      const ref = { id: asset.id, name: asset.name, art: asset.art };
      if (how === 'edit') return toGen(configFor('nano-banana-edit', { refs: [ref], prompt: '', folder: asset.folder }));
      if (how === 'animate')
        return toGen(configFor('veo-3-1-fast', { refs: [ref], prompt: 'Slow push-in, light drifting across the scene', folder: asset.folder, values: asset.ratio < 1 ? { aspect: '9:16' } : {} }));
      if (gen.model.refs.mode === 'none') gen.chooseModel('nano-banana-2');
      gen.addRef(ref);
      toGen();
    },
    askToFix: (run) => {
      setTab('chat');
      engine.askToFix(run);
    },
  };

  const runs = state.entries.flatMap((e) => (e.type === 'run' ? [e.run] : []));
  const running = runs.filter((r) => r.state === 'running').length;
  const shown = state.assets.find((a) => a.id === viewing);
  const library = pictures(state.assets);

  return (
    <div className="gx-flow" data-gx-tab={tab} style={{ width }}>
      <style>{`${TABS_CSS}${RUN_CSS}${FLOW_CSS}`}</style>
      {state.entries.length > 0 && <style>{`${state.entries.map((e) => `.gx-flow [data-item-key="${e.row}"]`).join(', ')} { display: none !important; }`}</style>}
      <Guide
        state={state}
        onFail={engine.setFailNext}
        onAsk={(text) => {
          setTab('chat');
          setAssetsOpen(false);
          setViewing(null);
          engine.ask(text);
        }}
        onReset={() => {
          engine.reset();
          gen.load(first);
          setTab('chat');
          setAssetsOpen(false);
          setSelected(null);
          setViewing(null);
        }}
      />
      {/* A browser window for the app (see withAppWindow in decorators): the transform holds its fixed
          bars, and `clip` keeps a focus or scrollIntoView inside from scrolling the window itself. */}
      <div
        ref={root}
        style={{ position: 'relative', width, height, overflow: 'clip', borderRadius: 12, transform: 'translateZ(0)', ['--lines-viewport' as string]: `${height}px` }}
      >
        <StoreOverrides value={store}>
          <App />
        </StoreOverrides>
      </div>

      {createPortal(
        <GenSide tab={tab} onTab={setTab} gen={gen} state={state} engine={engine} library={library} onOpenAssets={() => setAssetsOpen(true)} />,
        composerHost,
      )}
      {createPortal(
        <Tooltip label={running ? `Assets · ${running} running` : 'Assets'} position="right">
          <span style={{ position: 'relative', display: 'block' }}>
            <ActionIcon variant={assetsOpen ? 'light' : 'subtle'} color="gray" size="lg" aria-label="Assets" onClick={() => setAssetsOpen((o) => !o)}>
              <IconPhoto size={17} />
            </ActionIcon>
            {running > 0 && <span className="gx-rail-badge">{running}</span>}
          </span>
        </Tooltip>,
        railHost,
      )}
      {createPortal(
        <>
          {assetsOpen && (
            <Library
              assets={state.assets}
              folders={state.folders}
              runs={runs}
              spent={state.genCost}
              selected={selected}
              onSelect={setSelected}
              onClose={() => setAssetsOpen(false)}
              actions={actions}
              library={engine}
            />
          )}
          {shown && <Lightbox key={shown.id} asset={shown} state={state} actions={actions} onClose={() => setViewing(null)} />}
        </>,
        overHost,
      )}
      {state.entries.map((e) => (
        <EntryRow key={e.id} root={root} row={e.row}>
          {e.type === 'run' ? (
            <RunCard run={e.run} assets={state.assets} folders={state.folders} actions={actions} />
          ) : (
            <ProposalCard entry={e} engine={engine} state={state} onOpenAssets={() => setAssetsOpen(true)} />
          )}
        </EntryRow>
      ))}
    </div>
  );
}

function GenSide({
  tab,
  onTab,
  gen,
  state,
  engine,
  library,
  onOpenAssets,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  gen: Gen;
  state: EngineState;
  engine: Engine;
  library: ReturnType<typeof pictures>;
  onOpenAssets: () => void;
}) {
  return (
    <>
      <ComposerTabs tab={tab} onChange={onTab} />
      {tab === 'gen' && (
        <GenCard gen={gen} library={library} folders={state.folders} onOpenAssets={onOpenAssets} onGenerate={() => engine.generate(gen.config)} />
      )}
    </>
  );
}
