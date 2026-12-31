import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconCheck, IconPaperclip, IconPhotoPlus, IconSparkles, IconUpload } from '@tabler/icons-react';
import {
  annotates,
  attach,
  formatSeconds,
  GEN_KINDS,
  GEN_ROW_ORDER,
  genUsd,
  givenTo,
  needsWhat,
  placeholderFor,
  refKind,
  refOf,
  referencesInWords,
  settingOf,
  tagsIn,
  takesBoth,
  takesInWords,
  type AssetInfo,
  type GenConcept,
  type GenKind,
  type GenModel,
  type GenParam,
  type MentionCandidate,
  type PictureMark,
} from '@lines/shared';
import { folderPath, isPicture } from '../../lib/assets';
import { canUpload } from '../../lib/genApi';
import { assetOf, canTake, library, pickUpload, useAsset, useGenStore, type GenHandle } from '../../lib/gen';
import { has3dDrawing } from '../../lib/genPicker';
import { useStore } from '../../store';
import { usePictureMarks } from '../../lib/pictureMarks';
import { PictureAnnotator } from '../annotate/PictureAnnotator';
import { PictureMarkLines } from '../annotate/MarkedPicture';
import { useIsPhone, useNarrow } from '../../lib/layout';
import { appendTranscript, useVoiceDictation } from '../../lib/useVoiceDictation';
import { DictateButton } from '../DictateButton';
import { MentionInput, type MentionSource } from '../MentionInput';
import type { NamedCandidate } from '../MentionAutocomplete';
import { PillSwitch } from '../PillSwitch';
import { QuietMenu } from '../QuietMenu';
import { useFolderChoices } from '../assets/shared';
import { useAssetPicker, type AssetAsk } from '../assets/AssetPicker';
import { AssetFace } from './media';
import { ModelPicker } from './ModelPicker';
import { Opener } from './Opener';
import { CountSwitch, GenEffort, MenuLine, ParamControl, SettingGroup, SettingRow } from './ParamControl';
import { RefTiles } from './RefTiles';
import { spend } from './spend';
import styles from '../Composer.module.css';
import './gen.css';

/*
 * The Gen AI card: the composer in Gen AI mode, and the agent's proposal. Laid out like
 * the chat composer: prompt, then a settings row for what models share, then the toolbar
 * (attach, model, effort, how many, model settings | mic, Generate with its price inside).
 *
 * Under 660px it has one line of controls, as the chat composer does beside the Design
 * pane and on a phone: the model stays, the rest goes behind Options.
 *
 * Making and editing are one: an image attached to an image model is what it changes or
 * works from, as the prompt says. There is no editing mode or model. A clip's pictures are
 * its first and last frame or references, whichever the switch beside them says; clips and
 * sounds are references. An @ in the prompt names one: `@Image 1`, on every model.
 */

/** Under this the card goes to one line of controls, as the chat composer does. */
const COMPACT_WIDTH = 660;
/** Under this the line is a phone's: 340px beside a plan or a design, whose chat starts at 372px (PaneSplit.tsx). */
const TIGHT_WIDTH = 400;
/** And under this, with the chat dragged as narrow as it goes, even its few words are too many. */
const BARE_WIDTH = 320;

/** The types a model has a use for. A clip that would only be a picture is not looked for, though it may be brought. */
const kindsFor = (m: GenModel): GenKind[] => GEN_KINDS.filter((k) => (k === 'image' ? canTake(m, k) : !!m.references?.takes[k]));
/** Many at most, or the one it is about. */
const roomFor = (m: GenModel): number =>
  m.references ? Math.min(m.references.max ?? Infinity, Object.values(m.references.takes).reduce((sum, t) => sum + t.max, 0)) : m.frames?.last ? 2 : m.frames ? 1 : 0;

/** What attaching is called on a model: "Add references", "Add a start frame". */
function addWords(m: GenModel): { title: string; hint?: string } {
  if (m.needsRef) return { title: `Add the ${needsWhat(m)}` };
  if (m.kind === 'image') return { title: roomFor(m) > 1 ? 'Add images' : 'Add an image', hint: 'To change, or to work from' };
  if (m.kind === 'audio') return { title: 'Add a clip', hint: 'For sound that fits it' };
  return m.references ? { title: 'Add references', hint: referencesInWords(m.references).replace(/^u/, 'U') } : { title: m.frames?.last ? 'Add a start or end frame' : 'Add a start frame' };
}

/** What a draft works from: the latest of Assets first, a file of your own second. */
function RefChoice({ gen, onBrowse, onDone, phone }: { gen: GenHandle; onBrowse: () => void; onDone: () => void; phone?: boolean }) {
  const assets = useGenStore((s) => s.assets);
  const kinds = kindsFor(gen.model);
  const latest = assets.filter((a) => (a.kind === '3d' ? isPicture(a) && kinds.includes('image') : kinds.includes(a.kind))).slice(0, kinds.length > 1 ? 12 : 8);
  const used = (a: AssetInfo) => gen.given.refs.some((r) => r.ref.id === a.id);
  const add = (a: AssetInfo) => {
    gen.addRef(refOf(a));
    if (gen.given.refs.length + 1 >= roomFor(gen.model)) onDone();
  };
  return (
    <>
      {latest.length > 0 && (
        <div className="lines-gen-pics">
          {latest.map((a) => (
            <Tooltip key={a.id} label={a.name} openDelay={300} disabled={phone}>
              {/* One already in: another click takes it out. Never disabled, which would drop the focus Escape needs. */}
              <UnstyledButton className="lines-gen-pic" aria-label={`Use ${a.name}`} aria-pressed={used(a)} onClick={() => (used(a) ? gen.removeRef(a.id) : add(a))}>
                <AssetFace asset={a} />
                {a.kind !== 'image' && <span className="lines-gen-pic-time">{a.kind === 'audio' ? a.name : a.kind === '3d' ? '3D' : a.seconds ? formatSeconds(a.seconds) : 'Clip'}</span>}
                {used(a) && (
                  <span className="lines-gen-pic-on">
                    <IconCheck size={16} />
                  </span>
                )}
              </UnstyledButton>
            </Tooltip>
          ))}
        </div>
      )}
      {canUpload() && (
        <MenuLine
          phone={phone}
          icon={<IconUpload size={phone ? 18 : 13} />}
          label={phone && kinds.length === 1 ? 'Photo library or camera' : 'Upload a file'}
          onClick={() => {
            onDone();
            pickUpload(gen.draft.folder, kinds.map((k) => `${k}/*`).join(','), (made) => made.forEach((a) => gen.addRef(refOf(a))));
          }}
        />
      )}
      {assets.length > 0 && (
        <MenuLine
          phone={phone}
          icon={<IconPhotoPlus size={phone ? 18 : 13} />}
          label="Browse Assets"
          onClick={() => {
            onDone();
            onBrowse();
          }}
        />
      )}
      {!latest.length && !canUpload() && (
        <Text size="xs" c="dimmed" px={7} pb={7}>
          Nothing in Assets yet.
        </Text>
      )}
    </>
  );
}

/** Attach. `children` is the button, told whether its menu is open. */
function RefButton({ gen, onBrowse, phone, children }: { gen: GenHandle; onBrowse: () => void; phone?: boolean; children: (opened: boolean) => ReactNode }) {
  const [opened, setOpened] = useState(false);
  const { title, hint } = addWords(gen.model);
  return (
    <Opener
      phone={phone}
      title={title}
      opened={opened}
      onChange={setOpened}
      width={266}
      target={
        <span className={styles.anchor} onClick={() => setOpened((o) => !o)}>
          {children(opened)}
        </span>
      }
    >
      {!phone && <div className={styles.menuLabel}>{title}</div>}
      {hint && <div className="lines-gen-hint">{hint}</div>}
      <RefChoice gen={gen} onBrowse={onBrowse} onDone={() => setOpened(false)} phone={phone} />
    </Opener>
  );
}

/** Whether the pictures of a clip are its frames or references, on a model that takes them as either. */
function WaySwitch({ gen }: { gen: GenHandle }) {
  const { frames, references } = gen.model;
  // With a clip or a sound among them there is nothing to choose.
  const only = gen.draft.refs.some((r) => r.kind && references?.takes[r.kind]) || gen.given.refs.length > (frames?.last ? 2 : 1);
  if (!takesBoth(gen.model) || only || gen.given.way === 'none') return null;
  return (
    <div className="lines-gen-way">
      <PillSwitch
        aria-label="Use them as"
        value={gen.given.way}
        onChange={(way) => gen.setWay(way as 'frames' | 'references')}
        items={[
          { value: 'frames', label: 'Frames', tooltip: frames?.last ? 'The clip starts on the first, and ends on the second' : 'The clip starts on it' },
          { value: 'references', label: 'References', tooltip: 'Who or what is in the clip. Name them in the prompt with @' },
        ]}
      />
    </div>
  );
}

/** Which assets there is a place for in a draft, and how many. */
const askFor = ({ model, given }: GenHandle): Omit<AssetAsk, 'onDone'> => ({
  accepts: (a) => (a.kind === '3d' ? isPicture(a) && canTake(model, 'image') : canTake(model, a.kind)),
  max: Math.max(1, roomFor(model) - given.refs.length),
  taken: new Set(given.refs.map((r) => r.ref.id)),
});

/** How many assets an @ lists besides what is attached. */
const FOUND_MAX = 60;

/** What an @ in the prompt names: what is attached, then what could be. */
function useNames(gen: GenHandle, pick: (ask: AssetAsk) => void): MentionSource {
  const assets = useGenStore((s) => s.assets);
  return useMemo(() => {
    const { model, draft, given } = gen;
    const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return {
      find: (query) => {
        const has = (...texts: string[]) => texts.some((t) => plain(t).includes(plain(query)));
        const here = given.refs
          .filter((r) => has(r.name, r.ref.name))
          .map((r): MentionCandidate => ({ kind: 'attached', id: r.ref.id, label: r.name, detail: r.label === r.name ? r.ref.name : `${r.label}: ${r.ref.name}`, expansion: '' }));
        const more: NamedCandidate[] = [];
        for (const a of assets) {
          if (more.length >= FOUND_MAX) break;
          if (!canTake(model, refKind(a.kind)) || !has(a.name) || given.refs.some((r) => r.ref.id === a.id)) continue;
          // What it will be called, once it is attached with the name already in the prompt.
          const next = attach(model, { ...draft, prompt: `${draft.prompt} @Image 1` }, refOf(a));
          const label = next && givenTo(model, next).refs.find((r) => r.ref.id === a.id)?.name;
          if (label) more.push({ kind: 'asset', id: a.id, label, title: a.name, detail: `as ${label}`, expansion: '' });
        }
        return [...here, ...more];
      },
      onPick: (c) => {
        const asset = c.kind === 'asset' ? assetOf(c.id) : undefined;
        if (asset) gen.addRef(refOf(asset));
      },
      browse: (done) =>
        pick({
          ...askFor(gen),
          onDone: (chosen) => {
            // What each will be called once all of them are in, and named.
            let next = { ...draft, prompt: `${draft.prompt} @Image 1` };
            for (const a of chosen) next = attach(model, next, refOf(a)) ?? next;
            const names = givenTo(model, next).refs;
            for (const a of chosen) gen.addRef(refOf(a));
            done(chosen.flatMap((a) => {
              const ref = names.find((r) => r.ref.id === a.id);
              return ref ? [{ kind: 'attached', id: a.id, label: ref.name, detail: a.name, expansion: '' }] : [];
            }));
          },
        }),
      picture: (c, large) => {
        const asset = assetOf(c.id);
        return asset && (!large || asset.kind !== 'audio') ? (
          <span className={large ? 'lines-gen-named-large' : 'lines-gen-named'}>
            <AssetFace asset={asset} />
          </span>
        ) : null;
      },
    };
  }, [gen, assets, pick]);
}

const NO_MARKS: PictureMark[] = [];

const rowParamsOf = (params: GenParam[]) => GEN_ROW_ORDER.flatMap((c) => params.filter((p) => p.concept === c));

/**
 * A draft's settings as rows. Wide, only what the composer has no room for: the model's
 * own, and where the result is saved. `all` (one line of controls) brings in the ones
 * that otherwise stand in the settings row and the toolbar.
 */
function SettingsList({ gen, all, phone }: { gen: GenHandle; all?: boolean; phone?: boolean }) {
  const folders = useGenStore((s) => s.folders);
  const choices = useFolderChoices().own;
  // An agent, or a run loaded back, may name one that is not the user's own.
  const folder = folders.find((f) => f.id === gen.draft.folder);
  const own = gen.params.filter((p) => !p.concept);
  const effort = gen.params.find((p) => p.concept === 'effort');
  const row = (p: GenParam) => (
    <SettingRow key={p.id} label={p.label} tall={p.long}>
      <ParamControl model={gen.model} values={gen.draft.values} given={gen.given} param={p} onChange={(v) => gen.setValue(p.id, v)} inline={!phone} position="bottom-end" />
    </SettingRow>
  );
  return (
    <>
      {all && (
        <>
          {rowParamsOf(gen.params).map(row)}
          {/* Left out rather than disabled: a list has no place to keep for it. */}
          {effort && (
            <SettingRow label="Effort">
              <GenEffort model={gen.model.name} param={effort} value={gen.draft.values.effort} onChange={(v) => gen.setValue('effort', v)} inline={!phone} />
            </SettingRow>
          )}
          <SettingRow label="How many">
            <CountSwitch value={gen.draft.values.count} onChange={(v) => gen.setValue('count', v)} />
          </SettingRow>
        </>
      )}
      {own.length > 0 && <SettingGroup>{gen.model.name} only</SettingGroup>}
      {own.map(row)}
      <SettingGroup>Output</SettingGroup>
      <SettingRow label="Save to">
        <QuietMenu
          title="Folder"
          value={folder?.id ?? ''}
          onChange={(v) => gen.setFolder(v || null)}
          options={[
            { value: '', label: 'This session' },
            ...choices.concat(folder && !choices.includes(folder) ? folder : []).map((f) => ({ value: f.id, label: folderPath(folders, f.id) })),
          ]}
          inline={!phone}
          position="bottom-end"
        />
      </SettingRow>
    </>
  );
}

/** The settings only this model has, and where the result is saved. */
function MoreSettings({ gen }: { gen: GenHandle }) {
  const params = gen.params.filter((p) => !p.concept);
  const changed = params.some((p) => settingOf(p, gen.draft.values) !== settingOf(p, {}));
  const [opened, setOpened] = useState(false);
  return (
    <Opener
      title="Model settings"
      opened={opened}
      onChange={setOpened}
      width={300}
      target={
        <span className={styles.anchor} onClick={() => setOpened((o) => !o)}>
          <Tooltip label={params.length ? `${gen.model.name} settings` : 'Where it is saved'} openDelay={400} disabled={opened}>
            <UnstyledButton className={styles.iconButton} data-active={changed || undefined} aria-label="Model settings" aria-expanded={opened}>
              <IconAdjustmentsHorizontal size={15} />
              {changed && <span className="lines-gen-changed" />}
            </UnstyledButton>
          </Tooltip>
        </span>
      }
    >
      <SettingsList gen={gen} />
    </Opener>
  );
}

/** What a run would come out as, in as few words as fit beside the model. Null when all of it is left to the model. */
function briefOf(gen: GenHandle): string | null {
  const { values } = gen.draft;
  const said = (concept: GenConcept) => {
    const p = gen.params.find((x) => x.concept === concept);
    if (!p || values[p.id] === undefined) return null;
    const value = settingOf(p, values);
    if (value === 'auto') return null;
    return p.range ? formatSeconds(Number(value)) : (p.options?.find((o) => o.value === value)?.label ?? value);
  };
  return [said('aspect'), said('duration') ?? said('voice'), Number(values.count) > 1 && `×${values.count}`].filter(Boolean).join(' · ') || null;
}

/**
 * One line of controls: everything but the model is behind this, as chat's own Options
 * has it. The button says what matters most of it, since it is what the price is for.
 */
function Options({ gen, phone, tight, bare }: { gen: GenHandle; phone?: boolean; tight?: boolean; bare?: boolean }) {
  const [opened, setOpened] = useState(false);
  const brief = briefOf(gen);
  // A tight line has room for one of them beside a model's whole name: the icon while there is nothing to say.
  const icon = !tight || bare || !brief;
  const words = !tight || (!bare && brief);
  return (
    <Opener
      phone={phone}
      title="Options"
      opened={opened}
      onChange={setOpened}
      width={300}
      target={
        <UnstyledButton className={styles.picker} data-open={opened || undefined} aria-label="Options" aria-expanded={opened} onClick={() => setOpened((o) => !o)}>
          {icon && <IconAdjustmentsHorizontal size={words ? 14 : 16} />}
          {words && <span className={styles.pickerLabel}>{brief ?? 'Auto'}</span>}
        </UnstyledButton>
      }
    >
      <SettingsList gen={gen} all phone={phone} />
    </Opener>
  );
}

export function GenCard({
  sessionId,
  gen,
  sending,
  onGenerate,
  trailing,
  header,
  suggested,
  onFiles,
  draws,
}: {
  /** Whose machine the mic transcribes on. */
  sessionId: string;
  gen: GenHandle;
  sending?: boolean;
  onGenerate: () => void;
  /** In place of the mic: the proposal's Dismiss. */
  trailing?: ReactNode;
  /** Above everything: the heading of the agent's card. */
  header?: ReactNode;
  /** Other models the agent named, first in the picker where the card has no room to list them. */
  suggested?: string[];
  /** Takes files pasted into the prompt, in place of the card's own way. */
  onFiles?: (files: File[]) => void;
  /** Its pictures can be drawn on: a click opens one over the chat, and not large over everything. */
  draws?: boolean;
}) {
  const { model, params, given, draft, cost } = gen;
  const { refs } = given;
  const assets = useGenStore((s) => s.assets);
  const events = useStore((s) => s.transcripts[sessionId]);
  const renders = useMemo(() => has3dDrawing(sessionId, assets, events), [sessionId, assets, events]);
  const root = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();
  const narrow = useNarrow(root, COMPACT_WIDTH);
  const compact = phone || narrow;
  const under = useNarrow(root, TIGHT_WIDTH);
  const tight = phone || under;
  const bare = useNarrow(root, BARE_WIDTH);
  const dictation = useVoiceDictation(sessionId, (text) => gen.setPrompt(appendTranscript(draft.prompt, text)));
  const prompt = useRef<HTMLTextAreaElement>(null);
  const price = useRef<HTMLButtonElement>(null);
  // Out of the amount's way as it goes up, until the pointer comes back.
  const [tipOff, setTipOff] = useState(false);
  const { ask, node: picker } = useAssetPicker();
  const names = useNames(gen, ask);
  const browse = () => ask({ ...askFor(gen), onDone: (chosen) => chosen.forEach((a) => gen.addRef(refOf(a))) });
  const value = useMemo(
    () => ({
      text: draft.prompt,
      ranges: tagsIn(draft.prompt, given).map(({ start, end, given: r }) => ({ start, end, kind: 'attached', id: r.ref.id, label: r.name, detail: r.label === r.name ? r.ref.name : `${r.label}: ${r.ref.name}`, expansion: '' })),
    }),
    [draft.prompt, given],
  );
  const rowParams = rowParamsOf(params);
  const add = addWords(model);
  const takes = takesInWords(model);
  // What is drawn on the pictures. A model that cannot be told of it leaves it be, for the next one.
  const told = annotates(model);
  const held = usePictureMarks(
    useMemo(() => (told ? refs.filter((r) => r.kind === 'image').map((r) => ({ id: r.ref.id, label: r.label, marks: r.ref.marks ?? NO_MARKS })) : []), [refs, told]),
    gen.setMarks,
  );
  const [opened, setOpened] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const shown = useAsset(draws && held.pictures.some((p) => p.id === opened) ? opened : null);
  const openPicture = (id: string) => {
    if (assetOf(id)?.kind !== 'image' || !draws || !held.pictures.some((p) => p.id === id)) return false;
    setOpened(id);
    return true;
  };
  const box = root.current?.closest<HTMLElement>('[data-testid="composer"]') ?? null;
  const closePicture = () => {
    setOpened(null);
    setDrawing(false);
    held.pick(null);
  };
  const estimate = `${cost.approx ? '≈' : ''}${genUsd(cost.total)}`;
  const blocked = gen.blockReason ?? (dictation.voice !== 'idle' ? 'Finish dictating first' : null);
  const generate = () => {
    if (blocked || sending) return;
    setTipOff(true);
    closePicture();
    spend(price.current, estimate, onGenerate);
  };
  return (
    <div ref={root} className={styles.card} data-testid="gen-card" data-compact={compact || undefined} data-tight={tight || undefined}>
      {picker}
      {header}
      {(refs.length > 0 || model.needsRef) && (
        <div className="lines-gen-refs" style={header ? { marginTop: 5 } : undefined}>
          <RefTiles refs={refs} onRemove={gen.removeRef} onOpen={(asset) => openPicture(asset.id)} />
          {model.needsRef && refs.length === 0 && (
            <RefButton gen={gen} onBrowse={browse} phone={phone}>
              {() => (
                <UnstyledButton className="lines-gen-needs">
                  <IconPhotoPlus size={16} />
                  {add.title}
                </UnstyledButton>
              )}
            </RefButton>
          )}
          <WaySwitch gen={gen} />
        </div>
      )}
      <PictureMarkLines held={held} hint={drawing} onDone={() => box?.querySelector<HTMLElement>('[data-picture-stage]')?.focus({ preventScroll: true })} onShow={openPicture} />
      {shown &&
        box &&
        createPortal(
          <PictureAnnotator key={shown.id} id={shown.id} src={shown.url} name={shown.name} box={box} held={held} drawing={drawing} onDrawing={setDrawing} onClose={closePicture} />,
          box,
        )}
      {dictation.voiceError && (
        <Text size="xs" c="red" px={6} onClick={() => dictation.setVoiceError(null)} style={{ cursor: 'pointer' }}>
          {dictation.voiceError}
        </Text>
      )}
      <MentionInput
        // Measured anew once it is known how much room there is.
        key={compact ? 'compact' : 'wide'}
        textareaRef={prompt}
        minRows={compact ? 1 : 3}
        maxRows={compact ? 6 : 10}
        value={value}
        source={names}
        placeholder={`${placeholderFor(model, given)}${compact ? '' : ' (↵ to generate, ⇧↵ for newline)'}`}
        ariaLabel="Prompt"
        readOnly={dictation.voice !== 'idle'}
        onChange={(next) => gen.setPrompt(next.text)}
        // On a phone Return is a new line: Generate is right there.
        onSubmit={phone ? undefined : generate}
        onPasteFiles={(files) => {
          if (onFiles) onFiles(files);
          else if (takes && canUpload()) void library.upload(files, draft.folder).then((made) => made.forEach((a) => gen.addRef(refOf(a))));
        }}
      />
      {!compact && rowParams.length > 0 && (
        <div className={styles.tools} style={{ minHeight: 30 }}>
          {rowParams.map((p) => (
            <ParamControl key={p.id} model={model} values={draft.values} given={given} param={p} onChange={(v) => gen.setValue(p.id, v)} position="top-start" />
          ))}
        </div>
      )}
      <div className={styles.toolbar}>
        <div className={styles.tools}>
          {/* Compact, the agent's card has its images already, or takes one through the composer. */}
          {takes && !(compact && trailing) && (
            <RefButton gen={gen} onBrowse={browse} phone={phone}>
              {(opened) => (
                <Tooltip label={add.hint ? `${add.title}: ${add.hint.replace(/^./, (c) => c.toLowerCase())}` : add.title} openDelay={400} disabled={opened || phone}>
                  <UnstyledButton className={styles.iconButton} aria-label={add.title}>
                    <IconPaperclip size={compact ? 18 : 14} />
                  </UnstyledButton>
                </Tooltip>
              )}
            </RefButton>
          )}
          <ModelPicker model={model} onChange={gen.chooseModel} refs={draft.refs} suggested={compact ? suggested : undefined} renders={renders} phone={phone} />
          {compact ? (
            <Options gen={gen} phone={phone} tight={tight} bare={bare} />
          ) : (
            <>
              <GenEffort model={model.name} param={params.find((p) => p.concept === 'effort')} value={draft.values.effort} onChange={(v) => gen.setValue('effort', v)} />
              <CountSwitch value={draft.values.count} onChange={(v) => gen.setValue('count', v)} />
              <MoreSettings gen={gen} />
            </>
          )}
        </div>
        <div className={styles.tools}>
          {/* On a tight line the mic gives way once there is a prompt, as in a phone's messages, and the model's name keeps its room. */}
          {trailing ??
            (!(tight && draft.prompt.trim() && dictation.voice === 'idle') && <DictateButton dictation={dictation} iconSize={compact ? 18 : 16} showTimer keepFocus />)}
          <Tooltip label={blocked ?? `${cost.sum}. ${cost.approx ? 'The model says what it cost once it has run.' : 'Billed after the run.'}`} disabled={phone || (tipOff && !blocked)}>
            <span className={styles.anchor} onMouseEnter={() => setTipOff(false)}>
              <UnstyledButton
                ref={price}
                className={`${styles.send} ${styles.sendWide} lines-gen-price`}
                data-ready={!blocked || undefined}
                disabled={!!blocked || sending}
                aria-label={`Generate, about ${genUsd(cost.total)}`}
                onClick={generate}
              >
                {sending ? <Loader size={13} color="currentColor" /> : <IconSparkles size={14} />}
                {estimate}
              </UnstyledButton>
            </span>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
