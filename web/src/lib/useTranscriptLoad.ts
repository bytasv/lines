import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { send } from '../ws';
import { useSessionMachineHealth } from './can';
import { transcriptHasMore } from './transcriptPage';
import { clearTranscriptPageInFlight, requestTranscriptPage } from './transcriptBackfill';

/**
 * Loads the transcript of a session that is on screen: its end first, then page by page
 * back to the start of the file. `requestedAt` says since when it has been asked for.
 */
export function useTranscriptLoad(sessionId: string): { requestedAt: number | null; retry: () => void } {
  const { connected } = useSessionMachineHealth(sessionId);
  const loaded = useStore((s) => s.transcriptLoaded[sessionId]);
  // Gated on the session's own link: `send` drops a non-prompt message on a dead
  // link, and with `loaded` still unset nothing would ever re-send it — the
  // transcript stayed blank until the session was re-picked. Keying on
  // `connected` re-sends on every reconnect instead.
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  useEffect(() => {
    setRequestedAt(null);
  }, [sessionId]);
  const retry = () => {
    if (send({ type: 'loadTranscript', sessionId, page: {} })) setRequestedAt(Date.now());
  };
  // The tail page only (`page: {}`): a long transcript as one frame kept a phone
  // on "Loading transcript…" for the whole download and parse. The backfill
  // below pulls the rest.
  useEffect(() => {
    if (!loaded && connected) retry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, loaded, connected]);
  // Background backfill: one older page at a time until the cache reaches the
  // file's floor, so find-in-page, search jumps and rewind see the whole history.
  // Each reply moves the first seq, which re-runs this for the next page. Only what
  // is on screen backfills; others page in when opened.
  const firstSeq = useStore((s) => s.transcripts[sessionId]?.[0]?.seq);
  const hasMore = useStore((s) => transcriptHasMore(s.transcripts[sessionId], s.transcriptFloor[sessionId]));
  useEffect(() => {
    if (!connected) {
      clearTranscriptPageInFlight(sessionId);
      return;
    }
    if (!loaded || !hasMore || firstSeq === undefined) return;
    requestTranscriptPage(sessionId, firstSeq);
  }, [sessionId, loaded, connected, hasMore, firstSeq]);
  return { requestedAt, retry };
}
