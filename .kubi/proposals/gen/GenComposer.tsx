import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Loader, Popover, Textarea, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconAdjustmentsHorizontal,
  IconMessage,
  IconMicrophone,
  IconPaperclip,
  IconPhotoPlus,
  IconSparkles,
  IconUpload,
} from '@tabler/icons-react';
import { Composer } from '../../../web/src/components/Composer';
import styles from '../../../web/src/components/Composer.module.css';
// Seeds the app store the real composer reads (a live link, the models, the sessions).
import '../../decorators';
import { SESSION_IDLE } from '../../fixtures';
import { Scene, type Art } from './art';
import { FOLDERS, ROW_ORDER, defaults, folderPath, modelById, priceOf, usd, type Folder, type Kind, type ParamDef, type Values } from './catalog';
import { ModelPicker, type PickerMemory } from './ModelPicker';
import { ParamControl, QuietSelect, SettingRow } from './ui';

/*
 * Gen AI proposal (design only): the composer in Gen AI mode, and the
 * Chat / Gen AI tabs it sits under. Laid out like the chat composer: prompt,
 * then a settings row for what models share, then the toolbar (attach, model,
 * model settings | mic, Generate with its price inside).
 */

/** A picture used as a reference, a start frame or the image to edit. */
export interface RefItem {
  id: string;
  name: string;
  art: Art;
}

/** Everything one run needs: what the agent proposes, what a finished run can load back. */
export interface Config {
  modelId: string;
  values: Values;
  prompt: string;
  refs: RefItem[];
  folder: string | null;
}

export const SAMPLE_PROMPT: Record<Kind, string> = {
  image: 'Product flat-lay of the Lines desktop app on a walnut desk, soft morning light',
  edit: 'Make it evening: a dark window, the lamp and the screen as the only light',
  video: 'Slow dolly-in on the desk as the laptop screen lights up',
  audio: 'Warm lo-fi beat with soft keys and vinyl crackle, calm and focused',
};

export const SAMPLE_REFS: RefItem[] = [
  { id: 'ref-brand', name: 'brand-ref.png', art: { scene: 'studio', palette: 'mist', seed: 4 } },
  { id: 'ref-desk', name: 'desk-photo.jpg', art: { scene: 'desk', palette: 'morning', seed: 11 } },
  { id: 'ref-coast', name: 'coast-dusk.png', art: { scene: 'sea', palette: 'sunset', seed: 6 } },
  { id: 'ref-ridge', name: 'ridge-mist.png', art: { scene: 'hills', palette: 'mist', seed: 9 } },
];

/** The shared settings a model takes over from the last one, where it offers the same value. */
export function carryOver(from: Values, fromParams: ParamDef[], to: ParamDef[]): Values {
  const kept: Values = {};
  for (const p of to) {
    if (!p.concept) continue;
    const before = fromParams.find((x) => x.concept === p.concept);
    const value = before && from[before.id];
    if (value === undefined) continue;
    if (p.range) {
      const stops = p.range.marks;
      const n = Number(value);
      const near = stops ? stops.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)) : Math.min(p.range.max, Math.max(p.range.min, n));
      kept[p.id] = String(near);
    } else if (p.options?.some((o) => o.value === value)) kept[p.id] = value;
  }
  return kept;
}

export function configFor(modelId: string, over: Partial<Config> = {}): Config {
  const m = modelById(modelId);
  return {
    modelId: m.id,
    prompt: over.prompt ?? SAMPLE_PROMPT[m.kind],
    refs: over.refs ?? [],
    folder: over.folder === undefined ? 'hero' : over.folder,
    values: { ...defaults(m), ...over.values },
  };
}

export function useGen(initial: Config) {
  const [config, setConfig] = useState(initial);
  const [recent, setRecent] = useState<string[]>([initial.modelId, 'seedream-4-5', 'kling-2-6', 'elevenlabs-v3']);
  const [starred, setStarred] = useState<string[]>([]);
  const model = modelById(config.modelId);
  const patch = (p: Partial<Config>) => setConfig((c) => ({ ...c, ...p }));
  const shownRefs = config.refs.slice(0, model.refs.max);
  const { total, sum } = priceOf(model, config.values, config.prompt.length);
  const blockReason =
    model.refs.mode === 'required' && shownRefs.length === 0
      ? `Add the ${model.refs.label.toLowerCase()} first`
      : !config.prompt.trim() && !model.promptOptional
        ? 'Write a prompt first'
        : null;
  const memory: PickerMemory = {
    recent,
    starred,
    toggleStar: (id) => setStarred((s) => (s.includes(id) ? s.filter((x) => x !== id) : [id, ...s])),
  };
  return {
    config: { ...config, refs: shownRefs },
    model,
    shownRefs,
    total,
    sum,
    blockReason,
    memory,
    load: (next: Config) => setConfig(next),
    setPrompt: (prompt: string) => patch({ prompt }),
    setFolder: (folder: string | null) => patch({ folder }),
    setValue: (id: string, value: string) => setConfig((c) => ({ ...c, values: { ...c.values, [id]: value } })),
    chooseModel: (id: string) => {
      const next = modelById(id);
      setConfig((c) => ({
        ...c,
        modelId: id,
        values: { ...defaults(next), ...carryOver(c.values, modelById(c.modelId).params, next.params) },
      }));
      setRecent((r) => [id, ...r.filter((x) => x !== id)].slice(0, 8));
    },
    addRef: (ref: RefItem) =>
      setConfig((c) => {
        const now = c.refs.slice(0, model.refs.max);
        if (now.some((r) => r.id === ref.id)) return c;
        // A model that takes one image swaps it; the others fill up to their limit.
        if (model.refs.max === 1) return { ...c, refs: [ref] };
        return now.length >= model.refs.max ? c : { ...c, refs: [...now, ref] };
      }),
    removeRef: (id: string) => setConfig((c) => ({ ...c, refs: c.refs.filter((r) => r.id !== id) })),
  };
}

export type Gen = ReturnType<typeof useGen>;

/** Attach: recent pictures from Assets first, a file of your own second. */
function RefButton({ gen, library, onOpenAssets, children }: { gen: Gen; library: RefItem[]; onOpenAssets?: () => void; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const label = gen.model.refs.label.toLowerCase();
  const add = (ref: RefItem) => {
    gen.addRef(ref);
    if (gen.shownRefs.length + 1 >= gen.model.refs.max) setOpened(false);
  };
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="top-start"
      offset={8}
      classNames={{ dropdown: `${styles.palette} ${styles.menu}` }}
      styles={{ dropdown: { padding: 5, width: 266 } }}
    >
      <Popover.Target>
        <span className={styles.anchor} onClick={() => setOpened((o) => !o)}>
          {children}
        </span>
      </Popover.Target>
      <Popover.Dropdown>
        <div className={styles.menuLabel}>Add {/^[aeiou]/i.test(label) ? 'an' : 'a'} {label}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, padding: '0 5px 6px' }}>
          {library.slice(0, 8).map((r) => {
            const used = gen.shownRefs.some((x) => x.id === r.id);
            return (
              <Tooltip key={r.id} label={r.name} openDelay={300}>
                <UnstyledButton
                  aria-label={`Use ${r.name}`}
                  disabled={used}
                  onClick={() => add(r)}
                  style={{ aspectRatio: '1', borderRadius: 6, overflow: 'hidden', opacity: used ? 0.35 : 1 }}
                >
                  <Scene art={r.art} />
                </UnstyledButton>
              </Tooltip>
            );
          })}
        </div>
        <UnstyledButton
          className={styles.menuItem}
          onClick={() => add({ id: 'upload', name: 'my-photo.jpg', art: { scene: 'road', palette: 'mist', seed: 3 } })}
          style={{ width: '100%', minHeight: 28 }}
        >
          <span className={styles.menuItemLabel}>
            <IconUpload size={13} />
            Upload a file
          </span>
        </UnstyledButton>
        {onOpenAssets && (
          <UnstyledButton
            className={styles.menuItem}
            onClick={() => {
              setOpened(false);
              onOpenAssets();
            }}
            style={{ width: '100%', minHeight: 28 }}
          >
            <span className={styles.menuItemLabel}>
              <IconPhotoPlus size={13} />
              Browse Assets
            </span>
          </UnstyledButton>
        )}
      </Popover.Dropdown>
    </Popover>
  );
}

const folderOptions = (folders: Folder[]) => [
  { value: '', label: 'No folder' },
  ...folders.map((f) => ({ value: f.id, label: folderPath(folders, f.id) })),
];

/** The settings only this model has, and where the result is saved. */
function MoreSettings({ gen, folders }: { gen: Gen; folders: Folder[] }) {
  const params = gen.model.params.filter((p) => !p.concept);
  const changed = params.some((p) => gen.config.values[p.id] !== p.initial);
  return (
    <Popover position="top-start" offset={8} width={300} classNames={{ dropdown: `${styles.palette} ${styles.menu}` }} styles={{ dropdown: { padding: 5 } }}>
      <Popover.Target>
        <span className={styles.anchor}>
          <Tooltip label={params.length ? `${gen.model.name} settings` : 'Where it is saved'} openDelay={400}>
            <UnstyledButton className={styles.iconButton} data-active={changed || undefined} aria-label="Model settings">
              <IconAdjustmentsHorizontal size={15} />
              {changed && (
                <span
                  style={{ position: 'absolute', top: 6, right: 6, width: 5, height: 5, borderRadius: 3, background: 'var(--composer-text)' }}
                />
              )}
            </UnstyledButton>
          </Tooltip>
        </span>
      </Popover.Target>
      <Popover.Dropdown>
        {params.length > 0 && <div className={styles.menuLabel}>{gen.model.name} only</div>}
        {params.map((p) => (
          <SettingRow key={p.id} label={p.label}>
            <ParamControl param={p} value={gen.config.values[p.id]} onChange={(v) => gen.setValue(p.id, v)} inline position="bottom-end" />
          </SettingRow>
        ))}
        <div className={styles.menuLabel}>Output</div>
        <SettingRow label="Save to">
          <QuietSelect
            title="Folder"
            value={gen.config.folder ?? ''}
            onChange={(v) => gen.setFolder(v || null)}
            options={folderOptions(folders)}
            inline
            position="bottom-end"
          />
        </SettingRow>
      </Popover.Dropdown>
    </Popover>
  );
}

/**
 * Where the estimate sits. Chosen: 'button', inside Generate. The others are
 * kept for the comparison frame.
 */
export type PriceStyle = 'button' | 'beside' | 'row' | 'footer';

export function GenCard({
  gen,
  onGenerate,
  trailing,
  header,
  price = 'button',
  library = SAMPLE_REFS,
  folders = FOLDERS,
  onOpenAssets,
}: {
  gen: Gen;
  onGenerate?: () => void;
  /** In place of the mic: the proposal's Dismiss. */
  trailing?: ReactNode;
  /** Above everything: the heading of the agent's card. */
  header?: ReactNode;
  price?: PriceStyle;
  library?: RefItem[];
  folders?: Folder[];
  onOpenAssets?: () => void;
}) {
  const { model, shownRefs, config } = gen;
  // On its own (no transcript to answer it) Generate still shows it was pressed.
  const [sending, setSending] = useState(false);
  const rowParams = ROW_ORDER.flatMap((c) => model.params.filter((p) => p.concept === c));
  const refLabel = model.refs.label.toLowerCase();
  const estimate = usd(gen.total);
  const generate = () => {
    if (gen.blockReason || sending) return;
    if (onGenerate) return onGenerate();
    setSending(true);
    setTimeout(() => setSending(false), 1400);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    generate();
  };
  return (
    <div className={styles.card} data-testid="gen-card">
      {header}
      {(shownRefs.length > 0 || model.refs.mode === 'required') && (
        <div className={styles.attachments} style={header ? { marginTop: 5 } : undefined}>
          {shownRefs.map((r) => (
            <div key={r.id} className={styles.file}>
              <div className={styles.fileThumb}>
                <Scene art={r.art} />
              </div>
              <div className={styles.fileMeta}>
                <span className={styles.fileName}>{r.name}</span>
                <span className={styles.fileSize}>{model.refs.label}</span>
              </div>
              <UnstyledButton className={styles.fileRemove} aria-label={`Remove ${r.name}`} onClick={() => gen.removeRef(r.id)}>
                ×
              </UnstyledButton>
            </div>
          ))}
          {model.refs.mode === 'required' && shownRefs.length === 0 && (
            <RefButton gen={gen} library={library} onOpenAssets={onOpenAssets}>
              <UnstyledButton
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 46,
                  padding: '0 14px',
                  border: '1px dashed light-dark(var(--mantine-color-gray-4), #4a4a4a)',
                  borderRadius: 12,
                  color: 'var(--composer-muted)',
                  fontSize: 12.5,
                  fontWeight: 500,
                }}
              >
                <IconPhotoPlus size={16} />
                Add the {refLabel}
              </UnstyledButton>
            </RefButton>
          )}
        </div>
      )}
      <Textarea
        variant="unstyled"
        autosize
        minRows={3}
        maxRows={10}
        value={config.prompt}
        placeholder={`${model.placeholder} (↵ to generate, ⇧↵ for newline)`}
        aria-label="Prompt"
        onChange={(e) => gen.setPrompt(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        styles={{ input: { background: 'transparent', position: 'relative', paddingInline: 6 } }}
      />
      {rowParams.length > 0 && (
        <div className={styles.tools} style={{ minHeight: 30 }}>
          {rowParams.map((p) => (
            <ParamControl key={p.id} param={p} value={config.values[p.id]} onChange={(v) => gen.setValue(p.id, v)} position="top-start" />
          ))}
          {price === 'row' && (
            <span style={{ marginLeft: 'auto', paddingRight: 4, fontSize: 11.5, color: 'var(--composer-faint)', fontVariantNumeric: 'tabular-nums' }}>
              {gen.sum}
              <span style={{ marginLeft: 8, color: 'var(--composer-muted)', fontWeight: 500 }}>{estimate}</span>
            </span>
          )}
        </div>
      )}
      <div className={styles.toolbar}>
        <div className={styles.tools}>
          {model.refs.mode !== 'none' && (
            <RefButton gen={gen} library={library} onOpenAssets={onOpenAssets}>
              <Tooltip label={`Add a ${refLabel}`} openDelay={400}>
                <UnstyledButton className={styles.iconButton} aria-label={`Add ${refLabel}`}>
                  <IconPaperclip size={14} />
                </UnstyledButton>
              </Tooltip>
            </RefButton>
          )}
          <ModelPicker value={model.id} onChange={gen.chooseModel} memory={gen.memory} />
          <MoreSettings gen={gen} folders={folders} />
        </div>
        <div className={styles.tools}>
          {price === 'beside' && <span className={styles.cost} style={{ fontVariantNumeric: 'tabular-nums' }}>~{estimate}</span>}
          {trailing ?? (
            <Tooltip label="Dictate" openDelay={400}>
              <UnstyledButton className={styles.iconButton} aria-label="Dictate">
                <IconMicrophone size={16} />
              </UnstyledButton>
            </Tooltip>
          )}
          <Tooltip label={gen.blockReason ?? `${gen.sum}. Billed after the run.`}>
            <span className={styles.anchor}>
              <UnstyledButton
                className={styles.send}
                data-ready={!gen.blockReason || undefined}
                disabled={!!gen.blockReason}
                aria-label={`Generate, about ${estimate}`}
                onClick={generate}
                style={
                  price === 'button'
                    ? { width: 'auto', gap: 6, padding: '0 12px 0 10px', fontSize: 12.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }
                    : undefined
                }
              >
                {sending ? <Loader size={13} color="currentColor" /> : <IconSparkles size={price === 'button' ? 14 : 16} />}
                {price === 'button' && estimate}
              </UnstyledButton>
            </span>
          </Tooltip>
        </div>
      </div>
      {price === 'footer' && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: 4,
            padding: '8px 6px 0',
            borderTop: '1px solid light-dark(rgba(0, 0, 0, 0.06), rgba(255, 255, 255, 0.05))',
            fontSize: 11,
            lineHeight: '13px',
            color: 'var(--composer-faint)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span>
            About <span style={{ color: 'var(--composer-muted)', fontWeight: 500 }}>{estimate}</span> · {gen.sum}
          </span>
          <span>This month $18.40 of $50.00</span>
        </div>
      )}
    </div>
  );
}

/*
 * The composer's tabs, cut like the app's session tabs (`.lines-tab` in
 * index.css): clear at rest, the card's colour while active, curved into the
 * card, and square at the card's corner under the first tab.
 *
 * The composer card also has a sunken edge, which session tabs do not: a 1px
 * band of its own colour (its transparent border), then two inset shadows. The
 * active tab has the same edge. `.gx-join` redraws it where the two meet: a
 * strip in the card's colour over both edges, cut by a curve at each end. Its
 * pseudo-elements are the space *outside* the shape, left and right; they cast
 * the card's own shadows inwards, so the edge runs from tab to card unbroken.
 */
export const TABS_CSS = `
.gx-tabs { position: relative; z-index: 1; display: flex; align-items: flex-end; gap: 6px; height: 30px; align-self: stretch; }
.gx-tabs .gx-tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 13px 0 12px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 10px 10px 0 0;
  color: var(--mantine-color-dimmed);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 13px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: color 120ms ease;
}
.gx-tabs .gx-tab:hover { color: var(--mantine-color-text); }
.gx-tabs .gx-tab[data-active] {
  background: var(--composer-card);
  color: var(--mantine-color-text);
  -webkit-text-stroke: 0.3px currentColor;
  box-shadow: inset 0 0 2px 1px var(--composer-card-inset), inset 0 1px 0 var(--composer-card-top);
}
.gx-tabs .gx-tab > svg, .gx-tabs .gx-tab > .gx-label { position: relative; z-index: 1; flex-shrink: 0; }
/* 10px out for the curves; 9px up and 5px down, past both edges' shadows. */
.gx-tabs .gx-join {
  --cut-left: radial-gradient(circle at 0 0, transparent 8.7px, #000 9.3px);
  --cut-right: radial-gradient(circle at 100% 0, transparent 8.7px, #000 9.3px);
  display: none;
  position: absolute;
  left: -10px;
  right: -10px;
  bottom: -5px;
  height: 14px;
  overflow: hidden;
  background: var(--composer-card);
  -webkit-mask: var(--cut-left) left / 51% 100% no-repeat, var(--cut-right) right / 51% 100% no-repeat;
  mask: var(--cut-left) left / 51% 100% no-repeat, var(--cut-right) right / 51% 100% no-repeat;
  pointer-events: none;
}
.gx-tabs .gx-tab[data-active] .gx-join { display: block; }
.gx-tabs .gx-join::before, .gx-tabs .gx-join::after {
  content: '';
  position: absolute;
  top: -20px;
  bottom: 4px;
  width: 30px;
  box-shadow: 0 0 2px 1px var(--composer-card-inset), 0 1px 0 var(--composer-card-top);
}
.gx-tabs .gx-join::before { left: -20px; border-bottom-right-radius: 10px; }
.gx-tabs .gx-join::after { right: -20px; border-bottom-left-radius: 10px; }
/* The first tab runs straight down into the card's side. */
.gx-tabs .gx-tab[data-first] .gx-join { --cut-left: linear-gradient(#000, #000); left: -1px; }
.gx-tabs .gx-tab[data-first] .gx-join::before { left: -29px; bottom: -20px; border-radius: 0; }
/* The composer's own card, not the cards drawn on the same skin in the transcript. */
[data-gx-tab='chat'] [data-testid='composer'] [class*='Composer_card'] { border-top-left-radius: 0; }
@keyframes gx-dolly { from { transform: scale(1); } to { transform: scale(1.16); } }
`;

export type Tab = 'chat' | 'gen';

export function ComposerTabs({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }) {
  const item = (id: Tab, icon: ReactNode, label: string) => (
    <UnstyledButton
      role="tab"
      aria-selected={tab === id}
      className="gx-tab"
      data-active={tab === id || undefined}
      data-first={id === 'chat' || undefined}
      onClick={() => onChange(id)}
    >
      <span className="gx-join" />
      {icon}
      <span className="gx-label">{label}</span>
    </UnstyledButton>
  );
  return (
    <div className="gx-tabs" role="tablist" aria-label="Composer mode">
      {item('chat', <IconMessage size={13} />, 'Chat')}
      {item('gen', <IconSparkles size={13} />, 'Gen AI')}
    </div>
  );
}

/*
 * Kubi mounts an island in an inline-block host, so it takes its content's
 * width unless it sets one: `width` (px) gives these the composer's real width
 * (920px, the transcript column).
 */
export const widthStyle = (width?: number) => ({ width: width ? `${width}px` : '100%' });

/** The composer for one model, no tabs: for showing several models side by side. */
export function GenComposerCard({ model = 'nano-banana-2', width, price }: { model?: string; width?: number; price?: PriceStyle }) {
  const gen = useGen(useMemo(() => configFor(model, { refs: model === 'nano-banana-2' ? [SAMPLE_REFS[0]] : [] }), [model]));
  return (
    <div className={styles.palette} style={widthStyle(width)}>
      <GenCard gen={gen} price={price} />
    </div>
  );
}

/** The real chat composer at a set width (its own story sizes to its content). */
export function ChatComposer({ width }: { width?: number }) {
  return (
    <div className="gx-chat" style={widthStyle(width)}>
      <style>{`.gx-chat [class*='Composer_root'] { width: 100%; }`}</style>
      <Composer session={SESSION_IDLE} />
    </div>
  );
}

export function GenComposerTabs({ initial = 'gen', model = 'nano-banana-2', width }: { initial?: Tab; model?: string; width?: number }) {
  const [tab, setTab] = useState<Tab>(initial);
  // Held above the tabs, so a round trip through Chat keeps the Gen AI draft.
  const gen = useGen(useMemo(() => configFor(model, { refs: [SAMPLE_REFS[0]] }), [model]));
  return (
    <div className={`${styles.palette} gx-solo`} data-gx-tab={tab} style={{ ...widthStyle(width), display: 'flex', flexDirection: 'column' }}>
      <style>{`${TABS_CSS}
.gx-solo [class*='Composer_root'] { width: 100%; padding: 0; }
.gx-solo [class*='Composer_wrap'] { margin-inline: 0; }`}</style>
      <ComposerTabs tab={tab} onChange={setTab} />
      {tab === 'chat' ? <Composer session={SESSION_IDLE} /> : <GenCard gen={gen} />}
    </div>
  );
}
