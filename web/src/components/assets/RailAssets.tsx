import { useEffect } from 'react';
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { genEnded } from '@lines/shared';
import { seeGenRuns, useGenEnabled, useGenStore } from '../../lib/gen';
import { useStore } from '../../store';
import './assets.css';

/**
 * Assets in the rail, first of the bottom stack: lit, with the rail's white marker, while
 * the library is what the side panel shows. Blue counts what runs; a green dot is
 * something that finished out of sight.
 */
export function RailAssets() {
  const enabled = useGenEnabled();
  const shown = useStore((s) => s.assetsOpen && !s.projectsHidden);
  const setAssetsOpen = useStore((s) => s.setAssetsOpen);
  const running = useGenStore((s) => Object.values(s.jobs).filter((j) => !genEnded(j.state)).length);
  const unseen = useGenStore((s) => s.unseen.length > 0);
  useSeenRuns(shown);
  if (!enabled) return null;
  const label = running ? `Assets · ${running} running` : unseen ? 'Assets · something finished' : 'Assets';
  return (
    <Tooltip label={label} position="right">
      <span className="lines-gen-rail" data-active={shown || undefined}>
        <span className="lines-rail-pill" />
        <ActionIcon variant="subtle" color="gray" size={40} radius={12} className="lines-rail-action" aria-label={label} aria-pressed={shown} onClick={() => setAssetsOpen(!shown)}>
          <IconPhoto size={20} />
        </ActionIcon>
        {running > 0 ? <span className="lines-rail-badge">{running > 9 ? '9+' : running}</span> : unseen && <span className="lines-gen-rail-done" />}
      </span>
    </Tooltip>
  );
}

/** What finished counts as seen once the library shows, or the session it ran in. */
export function useSeenRuns(libraryShown: boolean): void {
  const unseen = useGenStore((s) => s.unseen);
  const jobs = useGenStore((s) => s.jobs);
  const session = useStore((s) => (s.activeAssetTab || s.activeFileTab ? null : s.selectedSessionId));
  const seen = unseen.length > 0 && (libraryShown || unseen.every((id) => jobs[id]?.sessionId === session));
  useEffect(() => {
    if (seen) seeGenRuns();
  }, [seen]);
}
