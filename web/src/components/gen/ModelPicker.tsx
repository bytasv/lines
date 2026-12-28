import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconAt, IconCheck, IconPhoto, IconSearch, IconStar, IconStarFilled, IconVolume, IconWand, IconX } from '@tabler/icons-react';
import { formatSeconds, GEN_KIND_LABEL, GEN_KINDS, givenTo, listPrice, referencesInWords, type GenKind, type GenModel, type GenRef } from '@lines/shared';
import { useGenStore } from '../../lib/gen';
import { useStore } from '../../store';
import { PillSwitch } from '../PillSwitch';
import styles from '../Composer.module.css';
import { KindGlyph, kindPills } from './KindGlyph';
import { MakerMark } from './MakerMark';
import { Opener } from './Opener';

/*
 * The model picker. One list per type: starred and recent models first, then the
 * featured ones, then the rest. Typing searches every type at once: matches in the open
 * type come first, the others below under their own type. Arrow keys move, Enter picks,
 * and left or right changes the type while the search is empty.
 *
 * A model is listed once, whatever it can take: a wand marks the image models that also
 * edit, an @ the video models that take references. With something attached, the ones that
 * cannot take it say so.
 */

/** `kind`: set while searching, when each section is a type. */
type Section = { title: string; kind?: GenKind; models: GenModel[] };

const NO_REFS: GenRef[] = [];
const WORD: Record<GenKind, string> = { image: 'image', video: 'clip', audio: 'sound' };

const edits = (m: GenModel) => m.kind === 'image' && !!m.references;
const wait = (seconds: number) => (seconds < 60 ? formatSeconds(seconds) : `${Math.round(seconds / 60)}m`);

const matches = (m: GenModel, query: string) => {
  const text = `${m.name} ${m.maker} ${m.blurb} ${GEN_KIND_LABEL[m.kind]} ${m.makes} ${m.sound ? 'sound audio' : ''} ${edits(m) ? 'edit' : ''} ${m.kind === 'video' && m.references ? 'omni reference references' : ''}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

function sectionsFor(models: GenModel[], kind: GenKind, query: string, recent: string[], starred: string[], suggested: string[]): Section[] {
  const q = query.trim();
  if (q) {
    const found = models.filter((m) => matches(m, q));
    return [kind, ...GEN_KINDS.filter((k) => k !== kind)]
      .map((k) => ({ title: GEN_KIND_LABEL[k], kind: k, models: found.filter((m) => m.kind === k) }))
      .filter((s) => s.models.length);
  }
  const all = models.filter((m) => m.kind === kind);
  const seen = new Set<string>();
  const take = (list: (GenModel | undefined)[]) =>
    list.filter((m): m is GenModel => !!m && m.kind === kind && !seen.has(m.slug) && (seen.add(m.slug), true));
  const named = (slugs: string[]) => slugs.map((slug) => models.find((m) => m.slug === slug));
  return [
    { title: 'Also good for this', models: take(named(suggested)) },
    { title: 'Starred', models: take(named(starred)) },
    { title: 'Recent', models: take(named(recent)).slice(0, 3) },
    { title: 'Featured', models: take(all.filter((m) => m.featured)) },
    // Over the limit of Recent, a model is still in the list.
    { title: `More ${GEN_KIND_LABEL[kind].toLowerCase()} models`, models: [] as GenModel[] },
  ]
    .map((s, i, list) =>
      i < list.length - 1 ? s : { ...s, models: all.filter((m) => !list.slice(0, -1).some((x) => x.models.includes(m))) },
    )
    .filter((s) => s.models.length);
}

function PickerPanel({
  model,
  onChoose,
  refs = NO_REFS,
  suggested = [],
  autoFocus,
  onEscape,
}: {
  model: GenModel;
  onChoose: (slug: string) => void;
  /** What is attached: the price is with it, and models that take none of it are dimmed. */
  refs?: GenRef[];
  /** The agent's other picks, on its card. */
  suggested?: string[];
  autoFocus?: boolean;
  onEscape?: () => void;
}) {
  const value = model.slug;
  const models = useGenStore((s) => s.models);
  const starred = useStore((s) => s.genStars);
  const recent = useStore((s) => s.genRecent);
  const toggleStar = useStore((s) => s.toggleGenStar);
  const [kind, setKind] = useState<GenKind>(model.kind);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Starring never reorders the open list under the pointer: the order is settled per
  // type and search.
  const [sections, slugs] = useMemo(() => {
    const s = sectionsFor(models, kind, query, recent, starred, suggested);
    return [s, s.flatMap((x) => x.models.map((m) => m.slug))] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, kind, query]);

  // A new list starts on the chosen model when it is there, else on the first row.
  useEffect(() => {
    setActive(!query && slugs.includes(value) ? value : (slugs[0] ?? ''));
    if (query) list.current?.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugs]);

  const move = (by: number) => {
    if (!slugs.length) return;
    const next = slugs[(Math.max(0, slugs.indexOf(active)) + by + slugs.length) % slugs.length];
    setActive(next);
    list.current?.querySelector(`[data-model="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter' && active) onChoose(active);
    else if (e.key === 'Escape' && query) setQuery('');
    else if (e.key === 'Escape') onEscape?.();
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !query) {
      const at = GEN_KINDS.indexOf(kind) + (e.key === 'ArrowRight' ? 1 : -1);
      setKind(GEN_KINDS[(at + GEN_KINDS.length) % GEN_KINDS.length]);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="lines-gen-picker" onKeyDown={onKeyDown}>
      <div className="lines-gen-picker-search">
        <IconSearch size={14} style={{ flexShrink: 0 }} />
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder={`Search ${models.length} models`}
          aria-label="Search models"
          spellCheck={false}
        />
        {query && (
          <UnstyledButton aria-label="Clear search" onClick={() => (setQuery(''), input.current?.focus())} style={{ display: 'flex', color: 'inherit' }}>
            <IconX size={13} />
          </UnstyledButton>
        )}
      </div>
      <PillSwitch
        aria-label="Model type"
        fullWidth
        value={query.trim() ? null : kind}
        onChange={(k) => {
          setQuery('');
          setKind(k);
          if (autoFocus) input.current?.focus();
        }}
        items={kindPills(GEN_KINDS.map((k) => ({ value: k, label: GEN_KIND_LABEL[k] })))}
      />
      <div className="lines-gen-picker-list" ref={list} role="listbox" aria-label="Models">
        {sections.length === 0 && (
          <div className="lines-gen-picker-empty">
            <span>No model matches “{query.trim()}”.</span>
          </div>
        )}
        {sections.map((s) => [
          <div key={s.title} className="lines-gen-picker-title">
            {s.kind && <KindGlyph kind={s.kind} size={12} />}
            {s.title}
          </div>,
          ...s.models.map((m) => {
            const star = starred.includes(m.slug);
            const given = givenTo(m, { refs });
            const left = refs.length - given.refs.length;
            const cannot = m.kind !== 'audio' && refs.length > 0 && !given.refs.length;
            return (
              <div
                key={m.slug}
                className="lines-gen-row"
                role="option"
                aria-selected={m.slug === value}
                data-model={m.slug}
                data-active={m.slug === active || undefined}
                data-cannot={cannot || undefined}
                onMouseMove={() => active !== m.slug && setActive(m.slug)}
                onClick={() => onChoose(m.slug)}
              >
                <Tooltip label={m.maker} openDelay={300} position="left">
                  <span className="lines-gen-row-mark">
                    <MakerMark id={m.makerId} name={m.maker} size={15} />
                  </span>
                </Tooltip>
                <div style={{ minWidth: 0 }}>
                  <div className="lines-gen-row-name">
                    {m.name}
                    {m.slug === value && <IconCheck size={13} aria-label="Selected" />}
                    <UnstyledButton
                      className="lines-gen-star"
                      data-on={star || undefined}
                      aria-label={star ? `Unstar ${m.name}` : `Star ${m.name}`}
                      aria-pressed={star}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStar(m.slug);
                      }}
                    >
                      {star ? <IconStarFilled size={11} /> : <IconStar size={12} />}
                    </UnstyledButton>
                  </div>
                  <div className="lines-gen-row-sub">
                    <span>{cannot ? `Can’t take ${refs.length > 1 ? 'what you attached' : `your ${WORD[refs[0].kind ?? 'image']}`}` : left && m.kind !== 'audio' ? `Takes ${given.refs.length} of your ${refs.length}` : m.blurb}</span>
                    {edits(m) ? (
                      <Tooltip
                        label={m.needsRef ? 'Works from an image' : `Also edits: takes ${referencesInWords(m.references!)}`}
                        openDelay={300}
                      >
                        <IconWand size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                      </Tooltip>
                    ) : (
                      <>
                        {m.frames && (
                          <Tooltip label={`${m.needsRef ? 'Needs' : 'Takes'} a start frame${m.frames.last ? ', and an end frame' : ''}`} openDelay={300}>
                            <IconPhoto size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                          </Tooltip>
                        )}
                        {m.references && (
                          <Tooltip label={`References: ${referencesInWords(m.references)}`} openDelay={300}>
                            <IconAt size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                          </Tooltip>
                        )}
                      </>
                    )}
                    {m.sound && (
                      <Tooltip label="Can make its own sound" openDelay={300}>
                        <IconVolume size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                      </Tooltip>
                    )}
                  </div>
                </div>
                <div>
                  <div className="lines-gen-row-price">{listPrice(m, given)}</div>
                  <div className="lines-gen-row-time">~{wait(m.seconds)}</div>
                </div>
              </div>
            );
          }),
        ])}
      </div>
      <div className="lines-gen-picker-foot">
        <span>↑↓ choose · ←→ type · ↵ use</span>
        <span>Prices from wiro</span>
      </div>
    </div>
  );
}

/** The model button, opening the picker above it, or in a sheet on a phone. */
export function ModelPicker({
  model,
  onChange,
  refs,
  suggested,
  phone,
}: {
  model: GenModel;
  onChange: (slug: string) => void;
  refs?: GenRef[];
  suggested?: string[];
  phone?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <Opener
      phone={phone}
      title="Model"
      opened={opened}
      onChange={setOpened}
      padding={0}
      target={
        <UnstyledButton
          className={styles.picker}
          aria-label={`Model: ${model.name}`}
          aria-expanded={opened}
          data-open={opened || undefined}
          onClick={() => setOpened((o) => !o)}
        >
          <MakerMark id={model.makerId} name={model.maker} size={13} />
          <span className={styles.pickerLabel}>{model.name}</span>
        </UnstyledButton>
      }
    >
      <PickerPanel
        model={model}
        refs={refs}
        suggested={suggested}
        // On a phone it would bring the keyboard up over the list.
        autoFocus={!phone}
        onEscape={() => setOpened(false)}
        onChoose={(slug) => {
          onChange(slug);
          setOpened(false);
        }}
      />
    </Opener>
  );
}
