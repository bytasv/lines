/**
 * A session's Kubi designs on a phone, which has no Design pane: pictures of them,
 * taken on the Mac with the repo's real components (server/src/kubiPreview.ts). Small
 * ones stand in a list under the reply of the turn that drew them; one tapped, or the
 * Designs button in the session's bar, opens them full screen.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Loader, Modal, UnstyledButton } from '@mantine/core';
import { useDocumentVisibility, useMediaQuery } from '@mantine/hooks';
import { IconRefresh, IconX } from '@tabler/icons-react';
import type { KubiPicture } from '@lines/shared';
import { useIsGuestOnSession, useSessionMachineHealth } from '../lib/can';
import { formatAgo } from '../lib/format';
import { heldPicture, useHeldPicture } from '../lib/heldPictures';
import { designPreviewAvailable } from '../lib/kubiEmbed';
import {
  aboutOf,
  closeDesigns,
  dropKubiPreviewProgress,
  noteKubiPictureGone,
  openDesigns,
  picturesOf,
  previewStatus,
  useDesignPreviews,
  useDesignTurn,
  useOpenDesigns,
  wantsPictures,
  type DesignTurn,
  type OpenDesigns,
  type PreviewStatus,
} from '../lib/kubiPreview';
import { useIsCoarse, useIsPhone } from '../lib/layout';
import { usePageFocused } from '../lib/pageFocus';
import { replyInChat, settlePlanDesign, useDesignSettles } from '../lib/planActions';
import { usePictureZoom } from '../lib/usePictureZoom';
import { sessionInFront, useStore } from '../store';
import { send } from '../ws';
import cs from './Composer.module.css';
import styles from './DesignPreview.module.css';
import { useKubiOrigin } from './KubiPane';
import { PaneFooter } from './PaneSplit';
import { PHONE_PALETTE, PhoneBar, PhoneIconButton } from './PhoneBar';

/** Whether pictures of this session's designs are offered on this screen. */
export function useDesignsOffered(sessionId: string | null): boolean {
  const kubiOrigin = useKubiOrigin();
  const isPhone = useIsPhone();
  const coarse = useIsCoarse();
  const guest = useIsGuestOnSession(sessionId ?? '');
  const session = useStore((s) => (sessionId ? s.sessions[sessionId] : undefined));
  return designPreviewAvailable({
    kubiOrigin,
    isPhone,
    coarse,
    linked: !!session?.design,
    owner: !guest && !session?.readOnly,
  });
}

/**
 * The pictures of a session's designs, and how they are getting on: of what `turn`
 * drew, or with `all` of the whole page. Asked for while the user is looking at the
 * session, when there are none yet or something was drawn after them.
 */
function useDesignPictures(sessionId: string, turn: DesignTurn | null, all: boolean) {
  const { pictures, progress, problem, error, gone } = useDesignPreviews(sessionId);
  const { connected, bridgeAttached } = useSessionMachineHealth(sessionId);
  const deviceId = useStore((s) => s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '');
  const able = useStore((s) => s.machines[deviceId]?.bridge?.designPreviews);
  useIsPhone(); // read again when a phone is turned: `sessionInFront` asks the window
  const front = useStore((s) => s.selectedSessionId === sessionId && sessionInFront(s));
  const seen = useDocumentVisibility() === 'visible' && front;
  const unseen = useStore((s) => s.sessions[sessionId]?.unseenDesigns);

  const reachable = connected && bridgeAttached;
  const drawn = turn?.drawn ?? '';
  const ask = (refresh = false) =>
    send({
      type: 'kubiPreview',
      sessionId,
      drawn,
      // Of the whole page, also the ones not seen yet: a picture then says which of them it shows.
      layers: [...new Set([...(turn?.layers ?? []).map((l) => l.id), ...(all ? (unseen ?? []) : [])])],
      ...(all ? { all } : {}),
      ...(refresh ? { refresh } : {}),
    });
  const ready = seen && reachable && able === true;
  useEffect(() => {
    // Once each time there is a reason to. What could not be done is said, not tried over and over.
    if (ready && (gone || wantsPictures(pictures, { drawn, all }))) ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, sessionId, drawn, all, gone]);
  useEffect(() => {
    if (!reachable) dropKubiPreviewProgress(sessionId);
  }, [reachable, sessionId]);

  return {
    pictures,
    status: previewStatus({ progress, problem, error }, { connected, bridgeAttached, able }),
    ask,
    /** The pictures are of the designs as they are now, not from before the last change. */
    current: !wantsPictures(pictures, { drawn, all }),
    source: { deviceId, connected: reachable, onGone: (id: string) => noteKubiPictureGone(sessionId, id) },
  };
}

type Source = ReturnType<typeof useDesignPictures>['source'];

/** The live components that did not load for this one. */
const missing = (p: KubiPicture) => `${p.failed.join(', ')} missing`;

/** What is being done about the pictures, or in their way. */
function Status({ status, onRetry }: { status: PreviewStatus; onRetry: () => void }) {
  return (
    <div className={styles.status} role="status">
      {status.busy && <Loader size={14} />}
      <span>
        {status.text}
        {status.detail && <span className={styles.detail}>{status.detail}</span>}
      </span>
      {status.retry && (
        <UnstyledButton className={styles.again} onClick={onRetry}>
          Try again
        </UnstyledButton>
      )}
    </div>
  );
}

// ── In the chat ──────────────────────────────────────────────────────────────

/** The room a small picture has, and how much taller than wide it is shown at most: the bridge's cut (desktop/src/kubiCamera.ts). */
const THUMB = { width: 150, height: 200, aspect: 2.2 };

function Thumb({ picture, source }: { picture: KubiPicture; source: Source }) {
  const small = useHeldPicture(picture.thumbId, source);
  const height = Math.min(picture.height, picture.width * THUMB.aspect);
  const scale = Math.min(1, THUMB.width / picture.width, THUMB.height / height);
  return (
    <span className={styles.thumb} style={{ width: picture.width * scale, height: height * scale }}>
      {small && <img src={small.src} alt="" draggable={false} />}
    </span>
  );
}

/** The designs `turn` drew, under its reply: each with its name and what the agent says it is about. */
export function DesignList({ sessionId, turn }: { sessionId: string; turn: DesignTurn }) {
  const { pictures, status, ask, source } = useDesignPictures(sessionId, turn, false);
  const shown = picturesOf(pictures, turn.layers);
  // With the pictures there, only what is happening to them, or could be done about them.
  const said = status && (!shown.length || status.retry || (status.busy && source.connected)) ? status : null;
  if (!shown.length && !said) return null;
  return (
    <div className={styles.list} data-testid="designs-in-chat">
      {shown.map((p) => {
        const about = aboutOf(p, turn.layers);
        return (
          <UnstyledButton
            key={p.frameId}
            className={styles.row}
            aria-label={`Open ${p.name}`}
            onClick={() => openDesigns({ sessionId, all: false, frameId: p.frameId })}
          >
            <Thumb picture={p} source={source} />
            <span className={styles.words}>
              <span className={styles.name}>{p.name}</span>
              {about && <span className={styles.about}>{about}</span>}
              {p.failed.length > 0 && <span className={styles.about}>{missing(p)}</span>}
            </span>
          </UnstyledButton>
        );
      })}
      {said && <Status status={said} onRetry={() => ask(shown.length > 0)} />}
      {shown.length > 0 &&
        pictures?.warnings.map((w) => (
          <span key={w} className={styles.about}>
            {w}
          </span>
        ))}
    </div>
  );
}

// ── Full screen ──────────────────────────────────────────────────────────────

/** One design, and the fingers on it. Its small picture stands in until the full one has come. */
function Slide({
  picture,
  shown,
  full,
  small,
  label,
  source,
  onFull,
}: {
  picture: KubiPicture;
  /** It is the one in view. */
  shown: boolean;
  /** Read the full picture, or just the small one. A slide out of reach holds neither. */
  full: boolean;
  small: boolean;
  label: string;
  source: Source;
  onFull: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const sharp = useHeldPicture(full ? picture.captureId : null, source);
  const rough = useHeldPicture(small ? picture.thumbId : null, source);
  usePictureZoom(stage, image, picture, shown);
  const isSharp = sharp?.id === picture.captureId;
  useEffect(() => {
    if (shown && isSharp) onFull();
  }, [shown, isSharp, onFull]);
  const src = (sharp ?? rough)?.src;
  return (
    <div ref={stage} className={styles.slide} role="group" aria-label={label} aria-hidden={!shown}>
      <img ref={image} className={styles.picture} src={src} alt="" draggable={false} data-rough={!isSharp || undefined} />
      {small && !src && <Loader size="sm" className={styles.wait} />}
    </div>
  );
}

function Viewer({ sessionId, all, frameId }: OpenDesigns) {
  const settles = useDesignSettles(sessionId);
  const turn = useDesignTurn(sessionId);
  const { pictures, status, ask, current: upToDate, source } = useDesignPictures(sessionId, turn, all);
  const shown = useMemo(
    () => (all ? (pictures?.pictures ?? []) : picturesOf(pictures, turn?.layers ?? [])),
    [all, pictures, turn],
  );
  const wide = useMediaQuery('(orientation: landscape)', undefined, { getInitialValueInEffect: false });

  // By name, not by number: new pictures may come in before it.
  const [current, setCurrent] = useState(frameId);
  const at = Math.max(0, shown.findIndex((p) => p.frameId === current));
  const picture = shown[at] as KubiPicture | undefined;
  const inView = picture?.frameId;
  useEffect(() => {
    if (inView) setCurrent(inView);
  }, [inView]);
  // Its full picture is read first, then the ones beside it.
  const captureId = picture?.captureId;
  const [sharp, setSharp] = useState<string>();
  const onFull = useCallback(() => setSharp(captureId), [captureId]);

  // In view and sharp, as it is now: seen. What is left goes off the session's dot.
  const unseen = useStore((s) => s.sessions[sessionId]?.unseenDesigns);
  const looking = usePageFocused();
  useEffect(() => {
    if (!picture || !unseen || !upToDate || !looking || sharp !== picture.captureId) return;
    const held = new Set([picture.frameId, ...picture.layers]);
    const nodeIds = unseen.filter((id) => held.has(id));
    if (nodeIds.length) send({ type: 'designsSeen', sessionId, nodeIds });
  }, [picture, unseen, upToDate, looking, sharp, sessionId]);

  const strip = useRef<HTMLDivElement>(null);
  /** The width the strip was last put in place at. */
  const width = useRef(0);
  const atRef = useRef(at);
  atRef.current = at;
  const go = (to: number, behavior: ScrollBehavior) =>
    strip.current?.scrollTo({ left: to * strip.current.clientWidth, behavior });
  const some = shown.length > 0;
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    // Laid out anew, as when the phone is turned: the same design stays in view.
    const place = () => {
      if (el.clientWidth === width.current) return;
      width.current = el.clientWidth;
      go(atRef.current, 'instant');
    };
    width.current = 0;
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [some]);
  useLayoutEffect(() => {
    const el = strip.current;
    if (el && Math.round(el.scrollLeft / el.clientWidth) !== atRef.current) go(atRef.current, 'instant');
  }, [shown]);
  const onScroll = () => {
    const el = strip.current;
    // Not put back in place yet: where the browser has it is nobody's choice.
    if (!el || el.clientWidth !== width.current) return;
    const next = shown[Math.round(el.scrollLeft / el.clientWidth)];
    if (next) setCurrent(next.frameId);
  };

  const choose = (p: KubiPicture) => {
    // As the composer does: what is written to stays open.
    useStore.getState().pinSessionTab(sessionId);
    // Its id too: a page can hold two designs of the same name.
    send({ type: 'prompt', sessionId, text: `Use ${p.name} (Kubi frame #${p.frameId})` });
    closeDesigns();
  };

  const choice = picture && (
    <Button radius="xl" size={wide ? 'xs' : 'md'} className={wide ? styles.useInBar : styles.use} onClick={() => choose(picture)}>
      Use {picture.name}
    </Button>
  );
  const ago = picture && formatAgo(picture.takenAt);
  const more = pictures?.all && pictures.more ? ` (${pictures.more} more in Kubi)` : '';
  const place = picture && [
    shown.length > 1 && `${at + 1} of ${shown.length}${more}`,
    `Taken ${ago === 'now' ? 'just now' : `${ago} ago`}`,
    picture.failed.length > 0 && missing(picture),
  ].filter(Boolean).join(' · ');
  const about = picture && aboutOf(picture, turn?.layers ?? []);

  return (
    <>
      <PhoneBar
        lead={
          <PhoneIconButton label="Close designs" onClick={closeDesigns}>
            <IconX size={20} />
          </PhoneIconButton>
        }
        title={picture?.name ?? 'Designs'}
        meta={wide ? place : about}
      >
        {picture && (
          <PhoneIconButton label="Refresh" disabled={status !== null && !status.retry} onClick={() => ask(true)}>
            <IconRefresh size={18} />
          </PhoneIconButton>
        )}
        {wide && choice}
      </PhoneBar>
      <div className={styles.stage}>
        {some ? (
          <div ref={strip} className={styles.strip} onScroll={onScroll} data-testid="designs-strip">
            {shown.map((p, i) => {
              const away = Math.abs(i - at);
              return (
                <Slide
                  key={p.frameId}
                  picture={p}
                  shown={!away}
                  full={!away || (away === 1 && (sharp === captureId || !!heldPicture(p.captureId)))}
                  small={away <= 2}
                  label={`${p.name}, ${i + 1} of ${shown.length}`}
                  source={source}
                  onFull={onFull}
                />
              );
            })}
          </div>
        ) : (
          !status && <div className={styles.nothing}>{pictures ? 'Nothing designed yet' : <Loader size="sm" />}</div>
        )}
        {status && (
          <div className={some ? styles.over : styles.nothing}>
            <Status status={status} onRetry={() => ask(some)} />
          </div>
        )}
      </div>
      {picture && !wide && (
        <footer className={styles.foot}>
          <p className={styles.place}>{place}</p>
          {/* The chat's list says them for the designs it has. */}
          {all && pictures && pictures.warnings.length > 0 && <p className={styles.warnings}>{pictures.warnings.join(' ')}</p>}
          {shown.length > 1 && (
            <div className={styles.dots}>
              {shown.map((p, i) => (
                <UnstyledButton
                  key={p.frameId}
                  className={styles.dot}
                  aria-label={`Show ${p.name}`}
                  aria-current={i === at || undefined}
                  onClick={() => go(i, 'smooth')}
                />
              ))}
            </div>
          )}
          {choice}
        </footer>
      )}
      {settles && (
        <PaneFooter says="Happy with the design?" phone>
          <UnstyledButton
            className={cs.ghostButton}
            onClick={() => {
              closeDesigns();
              replyInChat(sessionId);
            }}
          >
            Reply
          </UnstyledButton>
          <UnstyledButton
            className={cs.primaryButton}
            onClick={() => {
              settlePlanDesign(sessionId);
              closeDesigns();
            }}
          >
            Settle plan
          </UnstyledButton>
        </PaneFooter>
      )}
    </>
  );
}

/**
 * The designs full screen, whichever session they are of. Mounted by App, above the
 * phone and the desktop shell, so that turning a phone, which goes from one to the
 * other, leaves it open.
 *
 * It does not lock the page's scroll as other modals do: nothing in it leaves a finger
 * to the page, and the lock would take some of the strip's.
 */
export function DesignViewer() {
  const open = useOpenDesigns();
  // Another session has come forward, from a notification say: these are not its designs.
  const left = useStore((s) => open !== null && s.selectedSessionId !== open.sessionId);
  useEffect(() => {
    if (left) closeDesigns();
  }, [left]);
  // What was open stays drawn while it fades out.
  const last = useRef(open);
  if (open) last.current = open;
  const shown = last.current;
  return (
    <Modal.Root
      opened={open !== null}
      onClose={closeDesigns}
      fullScreen
      lockScroll={false}
      // Reply puts the focus in the message box itself.
      returnFocus={false}
      transitionProps={{ transition: 'fade', duration: 160 }}
      classNames={{ content: `${PHONE_PALETTE} ${styles.viewer}` }}
    >
      <Modal.Content aria-label="Designs" data-testid="design-viewer">
        {shown && <Viewer key={`${shown.sessionId}:${shown.all}:${shown.frameId}`} {...shown} />}
      </Modal.Content>
    </Modal.Root>
  );
}
