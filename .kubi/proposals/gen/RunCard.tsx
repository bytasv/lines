import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Group, Paper, Text, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconAdjustmentsHorizontal,
  IconAlertCircle,
  IconCheck,
  IconDownload,
  IconPhoto,
  IconPhotoEdit,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconRefresh,
  IconStar,
  IconStarFilled,
} from '@tabler/icons-react';
import { Scene, Waveform, type Art } from './art';
import { describe, folderPath, formatDuration, modelById, usd, type Folder } from './catalog';
import type { Config } from './GenComposer';
import { KindGlyph } from './ui';

/* Gen AI proposal (design only): one generation in the transcript, from queued to done, and its results. */

export interface Asset {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  art: Art;
  ratio: number;
  seconds?: number;
  /** What made it; none on an upload. */
  config?: Config;
  cost?: number;
  createdAt: number;
  folder: string | null;
  starred?: boolean;
}

export interface Run {
  id: string;
  config: Config;
  by: 'you' | 'agent';
  state: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: number;
  /** How long it takes, in seconds (the prototype's clock runs fast). */
  takes: number;
  estimate: number;
  /** What will come out, one per result. */
  arts: Art[];
  assetIds: string[];
  /** Width over height of what comes out. */
  ratio: number;
}

export interface RunActions {
  cancel: (run: Run) => void;
  again: (run: Run) => void;
  edit: (config: Config) => void;
  openAsset: (id: string) => void;
  view: (id: string) => void;
  /** Take a result on: as a reference, as the image to edit, or as a video's start frame. */
  use: (asset: Asset, how: 'reference' | 'edit' | 'animate') => void;
  star: (id: string) => void;
  askToFix: (run: Run) => void;
}

/** Re-renders while something runs, so its clock and progress move. */
export function useTicking(on: boolean, ms = 100) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(tick, ms);
    return () => clearInterval(t);
  }, [on, ms]);
}

export const progressOf = (run: Run) => Math.min(0.99, Math.max(0, (Date.now() - run.startedAt) / (run.takes * 1000)));

/** Plays a clip's or a track's clock; there is no real sound behind it. */
export function usePlayer(seconds: number) {
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const from = Date.now() - at * 1000;
    const t = setInterval(() => {
      const now = (Date.now() - from) / 1000;
      if (now >= seconds) {
        setPlaying(false);
        setAt(0);
      } else setAt(now);
    }, 80);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, seconds]);
  return { playing, at, toggle: () => setPlaying((p) => !p), seek: (s: number) => setAt(s) };
}

export function AudioRow({ seed, seconds, compact }: { seed: number; seconds: number; compact?: boolean }) {
  const player = usePlayer(seconds);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: compact ? 0 : '4px 2px' }}>
      <ActionIcon variant="default" radius="xl" size={compact ? 28 : 34} aria-label={player.playing ? 'Pause' : 'Play'} onClick={player.toggle}>
        {player.playing ? <IconPlayerPauseFilled size={compact ? 12 : 14} /> : <IconPlayerPlayFilled size={compact ? 12 : 14} />}
      </ActionIcon>
      <Waveform seed={seed} played={player.at / seconds} bars={compact ? 40 : 110} height={compact ? 28 : 40} />
      <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {player.playing ? `${formatDuration(Math.floor(player.at))} / ` : ''}
        {formatDuration(seconds)}
      </Text>
    </div>
  );
}

// Two classes on every button rule: Mantine's UnstyledButton reset weighs one, and comes later.
export const RUN_CSS = `
.gx-tile { position: relative; overflow: hidden; border-radius: 8px; background: var(--mantine-color-dark-6); cursor: pointer; }
.gx-tile-shade { position: absolute; inset: 0; opacity: 0; transition: opacity 120ms ease; background: linear-gradient(to bottom, rgba(0,0,0,0.42), transparent 34%, transparent 58%, rgba(0,0,0,0.62)); }
.gx-tile:hover .gx-tile-shade, .gx-tile:focus-within .gx-tile-shade, .gx-tile[data-show] .gx-tile-shade { opacity: 1; }
.gx-tile-top { position: absolute; top: 6px; right: 6px; display: flex; gap: 4px; }
.gx-tile-bottom { position: absolute; left: 6px; right: 6px; bottom: 6px; display: flex; flex-wrap: wrap; gap: 4px; }
.gx-tile .gx-chip { display: flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 6px; background: rgba(20,20,20,0.62); backdrop-filter: blur(8px); color: #f0f0f0; font-size: 11.5px; font-weight: 500; line-height: 14px; white-space: nowrap; transition: background 100ms ease; }
.gx-tile .gx-chip:hover { background: rgba(20,20,20,0.86); }
.gx-tile .gx-chip[data-square] { width: 24px; padding: 0; justify-content: center; }
.gx-tile-star { position: absolute; top: 6px; right: 6px; display: flex; color: #f0f0f0; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.6)); }
.gx-tile:hover .gx-tile-star { display: none; }
.gx-tile-badge { position: absolute; left: 8px; bottom: 8px; padding: 2px 6px; border-radius: 5px; background: rgba(20,20,20,0.62); color: #f0f0f0; font-size: 10.5px; line-height: 14px; font-variant-numeric: tabular-nums; }
.gx-tile:hover .gx-tile-badge { display: none; }
.gx-tile .gx-play { position: absolute; left: 50%; top: 50%; width: 44px; height: 44px; margin: -22px 0 0 -22px; display: flex; align-items: center; justify-content: center; border-radius: 22px; background: rgba(20,20,20,0.55); backdrop-filter: blur(8px); color: #fff; transition: opacity 150ms ease, background 100ms ease; }
.gx-tile .gx-play:hover { background: rgba(20,20,20,0.8); }
.gx-tile:not(:hover) .gx-play[data-playing] { opacity: 0; }
.gx-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: rgba(255,255,255,0.14); }
.gx-bar > span { display: block; height: 100%; background: rgba(255,255,255,0.86); transition: width 120ms linear; }
@keyframes gx-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: no-preference) { .gx-enter { animation: gx-in 220ms ease-out both; } }
`;

/** An action on a result. `square` leaves only the icon, with the label as its tooltip. */
function Chip({ label, icon, onClick, square }: { label: string; icon: ReactNode; onClick: () => void; square?: boolean }) {
  const chip = (
    <UnstyledButton
      className="gx-chip"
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
function ResultTile({ asset, height, actions }: { asset: Asset; height: number; actions: RunActions }) {
  const player = usePlayer(asset.seconds ?? 1);
  const video = asset.kind === 'video';
  // Three labelled actions need about 250px on one line; a narrower tile keeps their icons.
  const narrow = height * asset.ratio < 250;
  return (
    <div
      className="gx-tile gx-enter"
      role="button"
      tabIndex={0}
      aria-label={asset.name}
      style={{ height, aspectRatio: String(asset.ratio), maxWidth: '100%' }}
      onClick={() => actions.view(asset.id)}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && actions.view(asset.id)}
    >
      <Scene art={asset.art} moving={player.playing} />
      <div className="gx-tile-shade">
        <div className="gx-tile-top">
          <Chip
            square
            label={asset.starred ? 'Unstar' : 'Star'}
            icon={asset.starred ? <IconStarFilled size={12} /> : <IconStar size={13} />}
            onClick={() => actions.star(asset.id)}
          />
          <Chip square label="Download" icon={<IconDownload size={13} />} onClick={() => {}} />
        </div>
        <div className="gx-tile-bottom">
          {video ? (
            <Chip label="Use a frame" icon={<IconPhoto size={13} />} onClick={() => actions.use(asset, 'reference')} square={narrow} />
          ) : (
            <>
              <Chip label="Reference" icon={<IconPhoto size={13} />} onClick={() => actions.use(asset, 'reference')} square={narrow} />
              <Chip label="Edit" icon={<IconPhotoEdit size={13} />} onClick={() => actions.use(asset, 'edit')} square={narrow} />
              <Chip label="Animate" icon={<IconPlayerPlayFilled size={11} />} onClick={() => actions.use(asset, 'animate')} square={narrow} />
            </>
          )}
        </div>
      </div>
      {asset.starred && (
        <span className="gx-tile-star">
          <IconStarFilled size={13} />
        </span>
      )}
      {video && (
        <>
          <UnstyledButton
            className="gx-play"
            data-playing={player.playing || undefined}
            aria-label={player.playing ? 'Pause' : 'Play'}
            onClick={(e) => {
              e.stopPropagation();
              player.toggle();
            }}
          >
            {player.playing ? <IconPlayerPauseFilled size={18} /> : <IconPlayerPlayFilled size={18} />}
          </UnstyledButton>
          {!player.playing && player.at === 0 && <span className="gx-tile-badge">{formatDuration(asset.seconds ?? 0)}</span>}
          {(player.playing || player.at > 0) && (
            <span className="gx-bar">
              <span style={{ width: `${(player.at / (asset.seconds ?? 1)) * 100}%` }} />
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** Result size by how many there are and their shape, so a set fills the column without running past a screen. */
const tileHeight = (count: number, ratio: number) => {
  if (ratio < 0.9) return count > 2 ? 280 : 340;
  if (count === 1) return Math.min(340, 560 / ratio);
  return (892 - (count - 1) * 8) / count / ratio;
};

export function RunCard({ run, assets, folders, actions }: { run: Run; assets: Asset[]; folders: Folder[]; actions: RunActions }) {
  const { ratio } = run;
  const running = run.state === 'running';
  useTicking(running);
  const model = modelById(run.config.modelId);
  const progress = progressOf(run);
  const elapsed = Math.floor((Date.now() - run.startedAt) / 1000);
  const queued = running && progress < 0.12;
  const audio = model.kind === 'audio';
  const count = run.arts.length;
  const height = tileHeight(count, ratio);
  const ours = run.assetIds.map((id) => assets.find((a) => a.id === id)).filter((a): a is Asset => !!a);

  return (
    <Paper withBorder radius="md" p="sm" className="gx-enter" data-testid="run-card" data-state={run.state}>
      <Group justify="space-between" wrap="nowrap" gap="md" align="flex-start">
        <div style={{ minWidth: 0 }}>
          <Group gap={7} wrap="nowrap">
            <span style={{ display: 'flex', color: 'var(--mantine-color-dimmed)' }}>
              <KindGlyph kind={model.kind} size={15} />
            </span>
            <Text size="sm" fw={600} style={{ whiteSpace: 'nowrap' }}>
              {model.name}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {describe(model, run.config.values)}
            </Text>
          </Group>
          {run.config.prompt && (
            <Text size="sm" c="dimmed" lineClamp={2} mt={3}>
              {run.config.prompt}
            </Text>
          )}
        </div>
        <Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
          {running && (
            <>
              <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {queued ? 'Queued' : `Generating · ${formatDuration(elapsed)}`} · about {usd(run.estimate)}
              </Text>
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => actions.cancel(run)}>
                Cancel
              </Button>
            </>
          )}
          {run.state === 'done' && (
            <Group gap={5} wrap="nowrap">
              <IconCheck size={14} color="var(--mantine-color-green-5)" />
              <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {usd(run.estimate)} · {formatDuration(Math.round(run.takes))}
              </Text>
            </Group>
          )}
          {run.state === 'stopped' && (
            <Text size="xs" c="dimmed">
              Cancelled · nothing charged
            </Text>
          )}
        </Group>
      </Group>

      {run.state === 'failed' ? (
        <Group mt="sm" gap="sm" justify="space-between" wrap="nowrap">
          <Group gap={7} wrap="nowrap">
            <IconAlertCircle size={15} color="var(--mantine-color-red-5)" style={{ flexShrink: 0 }} />
            <Text size="sm">The model’s safety filter stopped this one. Nothing was charged.</Text>
          </Group>
          <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={() => actions.edit(run.config)}>
              Edit the prompt
            </Button>
            {/* A run of the agent's own it rewords without being asked. */}
            {run.by === 'you' && (
              <Button size="compact-xs" variant="default" onClick={() => actions.askToFix(run)}>
                Ask the agent to reword it
              </Button>
            )}
          </Group>
        </Group>
      ) : run.state === 'stopped' ? null : audio ? (
        <div style={{ marginTop: 10 }}>
          {running ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 2px', opacity: queued ? 0.4 : 1 }}>
              <ActionIcon variant="default" radius="xl" size={34} disabled aria-label="Play">
                <IconPlayerPlayFilled size={14} />
              </ActionIcon>
              <Waveform seed={run.arts[0].seed} played={progress} bars={110} height={40} />
            </div>
          ) : (
            ours[0] && <AudioRow seed={ours[0].art.seed} seconds={ours[0].seconds ?? 10} />
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          {running
            ? run.arts.map((art, i) => (
                <div key={i} className="gx-tile" style={{ height, aspectRatio: String(ratio), maxWidth: '100%', cursor: 'default' }}>
                  <div
                    style={{
                      position: 'absolute',
                      inset: -30,
                      filter: `blur(${(26 * (1 - progress) + 3).toFixed(1)}px) saturate(${(0.35 + progress * 0.6).toFixed(2)}) brightness(${(0.45 + progress * 0.45).toFixed(2)})`,
                      opacity: queued ? 0.25 : 1,
                      transition: 'filter 120ms linear, opacity 400ms ease',
                    }}
                  >
                    <Scene art={art} />
                  </div>
                  <span className="gx-bar">
                    <span style={{ width: `${queued ? 0 : progress * 100}%` }} />
                  </span>
                </div>
              ))
            : ours.map((a) => <ResultTile key={a.id} asset={a} height={height} actions={actions} />)}
        </div>
      )}

      {run.state === 'done' && (
        <Group mt={8} justify="space-between" wrap="nowrap" gap="md">
          <Group gap={2} ml={-6} wrap="nowrap">
            <Tooltip label={`Another ${count === 1 ? 'one' : 'set'} with the same settings`} openDelay={400}>
              <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconRefresh size={13} />} onClick={() => actions.again(run)}>
                Run again · {usd(run.estimate)}
              </Button>
            </Tooltip>
            <Tooltip label="Load this prompt and its settings into the Gen AI tab" openDelay={400}>
              <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconAdjustmentsHorizontal size={13} />} onClick={() => actions.edit(run.config)}>
                Edit settings
              </Button>
            </Tooltip>
          </Group>
          <Button size="compact-xs" variant="subtle" color="gray" mr={-6} onClick={() => ours[0] && actions.openAsset(ours[0].id)} style={{ minWidth: 0 }}>
            In {folderPath(folders, run.config.folder)}
          </Button>
        </Group>
      )}
    </Paper>
  );
}
