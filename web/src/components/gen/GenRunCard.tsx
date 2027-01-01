import { useRef, useState, type ReactNode } from 'react';
import { Collapse, Tooltip, UnstyledButton } from '@mantine/core';
import { IconDownload, IconFolder, IconPhoto, IconPlayerPauseFilled, IconPlayerPlayFilled, IconWand } from '@tabler/icons-react';
import {
  formatSeconds,
  genEnded,
  genErrorText,
  genUsd,
  givenTo,
  type Actor,
  type AssetInfo,
  type GenDraft,
  type GenRef,
  type GenResult,
  type GenView,
  type GivenRef,
} from '@lines/shared';
import { clockTime } from '../../lib/askLog';
import { folderPath, placeOfRun } from '../../lib/assets';
import { useIsGuestOnSession } from '../../lib/can';
import type { GenRun } from '../../lib/genCard';
import { cancelGen, library, openGenTab, runGen, takeAsset, useAsset, useGenJob, useGenModel, useGenStore, viewAsset, type AssetUse } from '../../lib/gen';
import { useIsPhone, useNarrow } from '../../lib/layout';
import { useStore } from '../../store';
import { send } from '../../ws';
import { AskCard, AskFooter, AskHeader, AskRow, ByWhom, Indicator, askStyles } from '../AskCard';
import { ShimmerText } from '../ShimmerText';
import composer from '../Composer.module.css';
import { assetDrag } from './AssetDrop';
import { MakerMark } from './MakerMark';
import { PictureAnnotationsLine } from '../annotate/MarkedPicture';
import { RefTiles } from './RefTiles';
import { AssetFace, AudioRow, genProgress, MakingFace, MakingSound, usePlayer, useTicking } from './media';
import { spend } from './spend';
import { TileStar } from './TileStar';
import { useScrub } from './useScrub';
import './gen.css';

/*
 * One generation in the transcript, from queued to done, and its results. Drawn as the
 * ask cards are once answered: what was asked for, the verdict under it, then what came
 * of it. Opening the card shows exactly what ran.
 */

/** Under this a card has no room for its settings across from its heading; opening it shows them. */
const SLIM = 660;

/** Model and settings, as the caption across from a card's heading. How many shows in the heading. */
export function GenSetup({ view, slim }: { view: GenView; slim?: boolean }) {
  return (
    <span className={askStyles.aside}>
      <MakerMark inline plain id={view.makerId} name={view.maker} size={11} />
      {[view.model, !slim && view.brief].filter(Boolean).join(' · ')}
    </span>
  );
}

const NO_REFS: GivenRef[] = [];

/** What was drawn on a run's pictures, folded to one line. The pictures are the owner's library's: others see the comments. */
function DrawnLine({ refs }: { refs: GenRef[] }) {
  const assets = useGenStore((s) => s.assets);
  const pictures = refs.flatMap((r, i) => (r.marks?.length ? [{ id: r.id, label: `Image ${i + 1}: ${r.name}`, src: assets.find((a) => a.id === r.id)?.url, marks: r.marks }] : []));
  return pictures.length ? <PictureAnnotationsLine pictures={pictures} /> : null;
}

/** What a card opens to: what it was made from, the prompt in full, then every setting by name. */
export function GenSpec({ prompt, settings, facts = [], refs = NO_REFS, drawn }: { prompt: string; settings: [string, string][]; facts?: [string, string][]; refs?: GivenRef[]; /** The draft's, for what is drawn on them. */ drawn?: GenRef[] }) {
  return (
    <div className="lines-gen-spec">
      {refs.length > 0 && (
        <div className="lines-gen-refs">
          <RefTiles refs={refs} />
        </div>
      )}
      {prompt && <div>{prompt}</div>}
      {drawn && <DrawnLine refs={drawn} />}
      <dl>
        {[...settings, ...facts].map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** One of the family's quiet buttons. `spends`: what the press costs, shown going as it is pressed. */
export function QuietAction({ label, onClick, tip, disabled, spends }: { label: string; onClick: () => void; tip?: string; disabled?: boolean; spends?: string }) {
  // Out of the amount's way as it goes up, until the pointer comes back.
  const [tipOff, setTipOff] = useState(false);
  const press = (button: HTMLElement) => {
    if (!spends) return onClick();
    setTipOff(true);
    spend(button, spends, onClick);
  };
  const button = (
    <UnstyledButton className={composer.ghostButton} disabled={disabled} onClick={(e) => press(e.currentTarget)} onMouseEnter={() => setTipOff(false)}>
      {label}
    </UnstyledButton>
  );
  return tip ? (
    <Tooltip label={tip} openDelay={500} disabled={tipOff}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}

/** An action on a result. `square` leaves only the icon, with the label as its tooltip. */
function Chip({ label, icon, onClick, square }: { label: string; icon: ReactNode; onClick: () => void; square?: boolean }) {
  const chip = (
    <UnstyledButton
      className="lines-gen-chip"
      data-square={square || undefined}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {icon}
      {!square && label}
    </UnstyledButton>
  );
  return square ? (
    <Tooltip label={label} openDelay={300}>
      {chip}
    </Tooltip>
  ) : (
    chip
  );
}

/** A finished picture or clip, with what you can do next on hover. */
function ResultTile({ asset, onOpen, onUse, own }: { asset: AssetInfo; onOpen: () => void; onUse: (how: AssetUse) => void; own: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLVideoElement>(null);
  const player = usePlayer(clip, asset.seconds);
  const video = asset.kind === 'video';
  const { scrubbing, layer } = useScrub(asset, () => [root.current], { off: player.playing });
  // Three labelled actions need about 250px on one line; a narrower tile keeps their icons.
  const narrow = useNarrow(root, 250);
  // Nothing hovers on a phone: a tap opens it large, where the same actions are.
  const phone = useIsPhone();
  return (
    <div
      ref={root}
      className="lines-gen-tile lines-gen-enter"
      data-scrubbing={scrubbing}
      role="button"
      tabIndex={0}
      aria-label={asset.name}
      {...(own && !phone ? assetDrag(asset) : {})}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen()}
    >
      {video ? (
        <>
          <video ref={clip} className="lines-gen-face" src={asset.url} poster={asset.thumb} preload={asset.thumb ? 'none' : 'metadata'} playsInline loop />
          {layer}
        </>
      ) : (
        <AssetFace asset={asset} />
      )}
      {!phone && own && (
        <div className="lines-gen-tile-shade">
          <div className="lines-gen-tile-top">
            <Chip square label="Download" icon={<IconDownload size={13} />} onClick={() => void library.download(asset.id)} />
          </div>
          <div className="lines-gen-tile-bottom">
            {video ? (
              <Chip label="Reference" icon={<IconPhoto size={13} />} onClick={() => onUse('reference')} square={narrow} />
            ) : (
              <>
                <Chip label="Reference" icon={<IconPhoto size={13} />} onClick={() => onUse('reference')} square={narrow} />
                <Chip label="Edit" icon={<IconWand size={13} />} onClick={() => onUse('edit')} square={narrow} />
                <Chip label="Animate" icon={<IconPlayerPlayFilled size={11} />} onClick={() => onUse('animate')} square={narrow} />
              </>
            )}
          </div>
        </div>
      )}
      <TileStar asset={asset} plain={phone || !own} />
      {video && (
        <>
          <UnstyledButton
            className="lines-gen-play"
            data-playing={player.playing || undefined}
            aria-label={player.playing ? 'Pause' : 'Play'}
            onClick={(e) => {
              e.stopPropagation();
              player.toggle();
            }}
          >
            {player.playing ? <IconPlayerPauseFilled size={18} /> : <IconPlayerPlayFilled size={18} />}
          </UnstyledButton>
          {!player.playing && player.at === 0 && player.seconds > 0 && <span className="lines-gen-tile-badge">{formatSeconds(player.seconds)}</span>}
          {player.at > 0 && !scrubbing && (
            <span className="lines-gen-bar">
              <span style={{ width: `${(player.at / (player.seconds || 1)) * 100}%` }} />
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** A result by what the transcript remembers of it: the asset itself while it exists. */
function Result({ result, endedAt, sound, slim, own, among, onUse }: { result: GenResult; endedAt?: number; sound: boolean; slim: boolean; own: boolean; among: string[]; onUse: (asset: AssetInfo, how: AssetUse) => void }) {
  const asset = useAsset(result.id);
  const loaded = useGenStore((s) => s.libraryLoaded && s.libraryAt > (endedAt ?? 0));
  const phone = useIsPhone();
  if (!asset)
    return (
      <div className="lines-gen-tile" style={sound ? { height: 28, aspectRatio: 'auto', background: 'none', cursor: 'default' } : { cursor: 'default' }}>
        <span className="lines-gen-gone">{loaded ? `${result.name} was deleted` : ''}</span>
      </div>
    );
  if (sound)
    return (
      <div {...(own && !phone ? assetDrag(asset) : {})}>
        <AudioRow asset={asset} compact={slim} />
      </div>
    );
  return <ResultTile asset={asset} own={own} onUse={(how) => onUse(asset, how)} onOpen={() => viewAsset(asset.id, among)} />;
}

/** Under this four to a row would be stamps: two. */
const NARROW = 460;

const chargedNothing = (costUsd: number | null | undefined) => (costUsd === 0 ? ' · nothing charged' : '');

export function GenRunCard({ sessionId, run, actor }: { sessionId: string; run: GenRun; actor?: Actor }) {
  const { start, end } = run;
  const { view, draft } = start;
  const job = useGenJob(start.jobId, !end && !run.sending && !run.refused);
  const state = run.refused ? 'failed' : (end?.state ?? job?.state ?? 'running');
  const running = !genEnded(state);
  const [open, setOpen] = useState(false);
  // Asked to stop: the provider has the last word, and until then it is still running.
  const [stopping, setStopping] = useState(false);
  // Pressed here, just now: its amount lights up once. A reloaded run's does not, nor somebody else's.
  const [pressed] = useState(!!run.sending);
  const folders = useGenStore((s) => s.folders);
  const source = useAsset(draft.refs[0]?.id);
  const model = useGenModel(draft.model);
  const phone = useIsPhone();
  const guest = useIsGuestOnSession(sessionId);
  const root = useRef<HTMLDivElement>(null);
  const slim = useNarrow(root, SLIM) || phone;
  const narrow = useNarrow(root, NARROW) || phone;
  useTicking(running);
  const started = job?.createdAt ?? run.startedTs;
  const progress = genProgress(job?.startedAt ?? started, view.seconds);
  const queued = state === 'queued' || state === 'submitting';
  const sound = view.kind === 'audio';
  const results = end?.assets ?? job?.assets ?? [];
  const first = results[0];
  // Where they are by now, else where they will be: with the first of a session, that has yet to be made.
  const place = useAsset(first?.id)?.folder ?? placeOfRun({ draft, sessionId }, folders);
  const called = useStore((s) => s.sessions[sessionId]?.name);
  const where = place ? folderPath(folders, place) : (called ?? 'Generations');
  const cost = end ? end.costUsd : (job?.actualUsd ?? null);
  // The same again costs what this one did, unless some of it is missing.
  const againUsd = state === 'succeeded' && cost && results.length === view.count ? cost : start.estimateUsd;
  const endedAt = run.endedTs ?? job?.finishedAt;
  const again = (next: GenDraft) => runGen(sessionId, next);

  const by = (
    <>
      <ByWhom verb="Run" actor={actor} /> · {clockTime(endedAt)}
    </>
  );
  const error = end?.error ?? job?.error;
  const short = results.length < view.count ? `${results.length} of ${view.count} generated` : 'Generated';
  const verdict: { indicator: ReactNode; label: ReactNode; aside: ReactNode } =
    state === 'succeeded'
      ? // The ring fills with a check once it is done, as an option does once picked.
        { indicator: <Indicator kind="radio" on />, label: cost === null ? short : `${short} · ${genUsd(cost)}`, aside: by }
      : state === 'canceled'
        ? { indicator: <Indicator kind="glyph" glyph="–" />, label: `Cancelled${chargedNothing(cost)}`, aside: by }
        : state === 'failed' || state === 'lost'
          ? { indicator: <Indicator kind="glyph" glyph="✕" />, label: run.refused ?? `${genErrorText(error ?? (state === 'lost' ? { code: 'lost', message: '' } : undefined))}${chargedNothing(cost)}`, aside: by }
          : {
              indicator: <Indicator kind="radio" />,
              label: queued ? 'Queued' : <ShimmerText>Generating</ShimmerText>,
              aside: (
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {`${formatSeconds(Math.max(0, Math.floor((Date.now() - ((!queued && job?.startedAt) || started)) / 1000)))} · `}
                  <span className={pressed ? 'lines-gen-about' : undefined}>about {genUsd(start.estimateUsd)}</span>
                </span>
              ),
            };
  const facts: [string, string][] = [
    ...(state === 'succeeded' && endedAt && endedAt > started ? [['Took', formatSeconds((endedAt - started) / 1000)] as [string, string]] : []),
    ...(error?.message ? [['The model said', error.message] as [string, string]] : []),
  ];
  const openFolder = () => {
    const app = useStore.getState();
    if (app.phoneView !== null) {
      app.setAssetsOpen(true, place);
      app.setPhoneView('sessions');
      return;
    }
    app.setAssetsOpen(true);
    app.openAssetTab({ folder: place ?? 'all' }, 'preview', { name: where });
  };

  return (
    <div className="lines-gen-enter" data-testid="gen-run-card" data-state={state}>
      <AskCard testId="gen-run" cardRef={root} phone={phone} label={view.title}>
        <AskHeader mark="none" wrap dim title={view.title} aside={<GenSetup view={view} slim={slim} />} chevron={open ? 'open' : 'closed'} onToggle={() => setOpen((o) => !o)} />
        <div className={askStyles.rows}>
          <AskRow
            readOnly
            picked={!running}
            indicator={verdict.indicator}
            label={verdict.label}
            aside={verdict.aside}
            description={
              !open && (draft.prompt || draft.refs.some((r) => r.marks?.length)) ? (
                <>
                  {draft.prompt && <span className="lines-gen-oneline">{draft.prompt}</span>}
                  <DrawnLine refs={draft.refs} />
                </>
              ) : undefined
            }
          />
        </div>
        <Collapse expanded={open} transitionDuration={150}>
          {/* The files are the owner's library's: nobody else has them. */}
          <GenSpec prompt={draft.prompt} settings={view.settings} facts={facts} drawn={open ? draft.refs : undefined} refs={model && open && !guest ? givenTo(model, draft).refs : undefined} />
        </Collapse>

        {(running || results.length > 0) && (
          <div className={askStyles.slot}>
            {sound ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {running
                  ? Array.from({ length: view.count }, (_, i) => <MakingSound key={i} progress={queued ? 0 : progress} compact={slim} />)
                  : results.map((r) => <Result key={r.id} result={r} endedAt={endedAt} sound slim={slim} own={!guest} among={[]} onUse={() => {}} />)}
              </div>
            ) : (
              // Always four, the most a run makes, so every run's are the same size.
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${narrow ? 2 : 4}, minmax(0, 1fr))`, gap: 8 }}>
                {running
                  ? Array.from({ length: view.count }, (_, i) => (
                      <div key={i} className="lines-gen-tile" style={{ cursor: 'default' }}>
                        <MakingFace kind={view.kind} progress={queued ? 0 : progress} from={source} />
                      </div>
                    ))
                  : results.map((r) => (
                      <Result
                        key={r.id}
                        result={r}
                        endedAt={endedAt}
                        sound={false}
                        slim={slim}
                        own={!guest}
                        among={results.map((x) => x.id)}
                        onUse={(asset, how) => takeAsset(sessionId, asset, how)}
                      />
                    ))}
              </div>
            )}
          </div>
        )}

        {!guest && (
          <div className="lines-gen-edge">
            <AskFooter
              hints={
                (running || state === 'succeeded') && (
                  <UnstyledButton className={composer.ghostButton} disabled={running} onClick={openFolder} aria-label={`Open in Assets: ${where}`}>
                    <IconFolder size={12} />
                    {where}
                  </UnstyledButton>
                )
              }
            >
              {running && !run.sending && (
                <QuietAction
                  label={stopping ? 'Cancelling…' : 'Cancel'}
                  disabled={stopping}
                  onClick={() => {
                    setStopping(true);
                    void cancelGen(start.jobId).then((asked) => !asked && setStopping(false));
                  }}
                />
              )}
              {(state === 'failed' || state === 'lost') && (
                <>
                  <QuietAction label={error?.code === 'safety' || error?.code === 'input' ? 'Edit the prompt' : 'Edit settings'} onClick={() => openGenTab(sessionId, draft)} />
                  {/* A run of the agent's own it rewords without being asked. */}
                  {start.by === 'user' && error?.code === 'safety' && (
                    <QuietAction
                      label="Ask the agent to reword it"
                      onClick={() =>
                        send({
                          type: 'prompt',
                          sessionId,
                          text: `This generation was blocked by the model’s safety filter. Reword the prompt so it passes, and propose it again with the same model and settings (${view.model}${view.brief ? `, ${view.brief}` : ''}).\n\n> ${draft.prompt.replace(/\n/g, '\n> ')}`,
                        })
                      }
                    />
                  )}
                  {error?.code !== 'safety' && error?.code !== 'input' && (
                    <QuietAction label={`Try again · ${genUsd(start.estimateUsd)}`} spends={genUsd(start.estimateUsd)} onClick={() => void again(draft)} />
                  )}
                </>
              )}
              {(state === 'succeeded' || state === 'canceled') && (
                <>
                  <QuietAction label="Edit settings" tip="Load this prompt and its settings into the Gen AI tab" onClick={() => openGenTab(sessionId, draft)} />
                  <QuietAction label={`Run again · ${genUsd(againUsd)}`} spends={genUsd(againUsd)} tip="Again, with the same settings" onClick={() => void again(draft)} />
                </>
              )}
            </AskFooter>
          </div>
        )}
      </AskCard>
    </div>
  );
}
