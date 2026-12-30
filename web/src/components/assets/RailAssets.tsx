import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ActionIcon, Popover, Tooltip } from '@mantine/core';
import { IconPhoto, IconStarFilled } from '@tabler/icons-react';
import { fileOfAsset, genEnded, type AssetInfo } from '@lines/shared';
import { assetRatio, countPlaces, inPlace, NEW_FOLDER, tagAt, takesDrop, type Place } from '../../lib/assets';
import { library, seeGenRuns, useAssetsEnabled, useGenStore, viewAsset } from '../../lib/gen';
import { useStore } from '../../store';
import { LANDING_MS, starLanding, type Landing } from '../gen/drawStarDust';
import { MiniLibrary, type Landed } from './MiniLibrary';
import { assetRef, openLibraryTab } from './shared';
import './assets.css';

/**
 * Assets in the rail, first of the bottom stack: lit, with the rail's white marker, while
 * the library is what the side panel shows. Blue counts what runs; a green dot is
 * something that finished out of sight.
 *
 * Resting on it opens the library small beside it (MiniLibrary), unless all of it shows
 * already. Something dragged out of the chat can be let go on it, which stars it, or in the
 * small library, which opens for that whatever the side panel shows.
 */
export function RailAssets() {
  const enabled = useAssetsEnabled();
  const shown = useStore((s) => s.assetsOpen && !s.projectsHidden);
  const setAssetsOpen = useStore((s) => s.setAssetsOpen);
  const running = useGenStore((s) => Object.values(s.jobs).filter((j) => !genEnded(j.state)).length);
  const unseen = useGenStore((s) => s.unseen.length > 0);
  useSeenRuns(shown);
  const mini = useMini(enabled, shown);
  if (!enabled) return null;
  const label = running ? `Assets · ${running} running` : unseen ? 'Assets · something finished' : 'Assets';
  return (
    <span className="lines-gen-rail" data-active={shown || undefined} {...mini.events}>
      <span className="lines-rail-pill" />
      <Popover
        opened={mini.open}
        // Shut by what is under `useMini`: a press on the note's Undo is not one outside.
        closeOnClickOutside={false}
        closeOnEscape={false}
        returnFocus={false}
        withRoles={false}
        position="right-end"
        offset={22}
        width={576}
        // As the inbox: beside the rail, under every modal (200).
        zIndex={180}
        transitionProps={{ transition: OPENS, duration: 180, timingFunction: 'cubic-bezier(0.32, 0.72, 0, 1)' }}
        classNames={{ dropdown: 'lines-mini' }}
      >
        <Popover.Target>
          <Tooltip label={label} position="right" disabled={mini.open || !shown}>
            <ActionIcon
              variant="subtle"
              color="gray"
              size={40}
              radius={12}
              className="lines-rail-action lines-gen-rail-button"
              aria-label={label}
              aria-pressed={shown}
              aria-expanded={mini.open}
              data-on={(mini.open && !mini.takes) || undefined}
              data-call={(mini.calls && !mini.takes) || undefined}
              data-takes={mini.takes || undefined}
              onDragEnter={mini.onButton}
              onClick={() => {
                mini.shut();
                setAssetsOpen(!shown);
              }}
            >
              {mini.takes ? <IconStarFilled size={19} /> : <IconPhoto size={20} />}
            </ActionIcon>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown ref={mini.panel}>
          <MiniLibrary
            {...mini.shows}
            onAll={() => {
              mini.shut();
              setAssetsOpen(true);
            }}
            onOpen={(id, among) => {
              mini.shut();
              const app = useStore.getState();
              // Large over the chat, where there is one to be over.
              if (app.selectedSessionId && !app.activeAssetTab && !app.activeFileTab) viewAsset(id, among);
              else openLibraryTab(assetRef(id));
            }}
            onClose={mini.shut}
          />
        </Popover.Dropdown>
      </Popover>
      {running > 0 ? <span className="lines-rail-badge">{running > 9 ? '9+' : running}</span> : unseen && <span className="lines-gen-rail-done" />}
    </span>
  );
}

const OPENS = {
  in: { opacity: 1, transform: 'none' },
  out: { opacity: 0, transform: 'translateX(-10px) scale(0.97)' },
  common: { transformOrigin: '0 calc(100% - 20px)' },
  transitionProperty: 'opacity, transform',
};

/** The pointer rests on the button this long before it opens, and is gone this long before it shuts. */
const OPEN_MS = 150;
const SHUT_MS = 320;
/** Faded by then. */
const GONE_MS = 220;
/** The same with something dragged, and after it was let go: long enough to see it come down. */
const DRAG_SHUT_MS = 260;
const LANDED_MS = 2000;

type Mode = 'shut' | 'look' | 'drag';

/** When the small library is open, and what is let go in it. */
function useMini(enabled: boolean, shown: boolean) {
  const dragging = useGenStore((s) => s.dragging);
  const file = useGenStore((s) => s.draggingFile);
  const held = useMemo(() => (enabled ? (dragging ?? (file && [file])) : null), [enabled, dragging, file]);
  const [mode, setMode] = useState<Mode>('shut');
  const [at, show] = useState<Place>('starred');
  const [landed, setLanded] = useState<Landed | null>(null);
  const [naming, setNaming] = useState(false);
  const [landing, setLanding] = useState<Landing | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** What the events go by: they come faster than anything is drawn. */
  const now = useRef({ mode, at, over: false, inner: false, before: at, until: 0, seq: 0, typed: null as string | null });
  now.current.mode = mode;
  const go = (next: Mode) => {
    now.current.mode = next;
    setMode(next);
  };
  const setAt = (place: Place) => {
    now.current.at = place;
    show(place);
  };

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const soon = (ms: number, then: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(then, ms);
  };

  const latest = useRef(landed);
  latest.current = landed;
  /** What was let go is one of the library's own from now on. */
  const settle = () => {
    const made = latest.current?.folder;
    if (now.current.at === NEW_FOLDER) setAt(made?.id ?? 'starred');
    latest.current = null;
    setLanded(null);
    setNaming(false);
    setLanding(null);
  };
  const shut = () => {
    if (now.current.mode === 'shut') return clearTimeout(timer.current);
    go('shut');
    // As it is while it fades: and a name being typed is still to be had when its field is left.
    soon(GONE_MS, settle);
  };
  /** Once the pointer has been gone for as long: not before the dust is done, nor while something is typed in it. */
  const leave = (ms: number) =>
    soon(ms, () => {
      const { over, until } = now.current;
      if (over) return;
      const field = document.activeElement;
      const typing = field instanceof HTMLInputElement && !!panel.current?.contains(field);
      if (typing || Date.now() < until) leave(SHUT_MS);
      else shut();
    });

  // A press anywhere else. The note's Undo takes back what was done here, and is seen to.
  const open = mode !== 'shut';
  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      const to = e.target as Element;
      if (panel.current?.contains(to) || to.closest?.('.lines-gen-rail, .lines-gen-note')) return;
      shut();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('touchstart', onDown, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('touchstart', onDown, true);
    };
  }, [open]);

  // Where a drag is, by what it last came upon: not every browser says where it went when it leaves.
  const carried = !!held;
  useEffect(() => {
    if (!open || !carried) return;
    const onEnter = (e: Event) => {
      const to = e.target as Element;
      if (panel.current?.contains(to) || to.closest?.('.lines-gen-rail')) clearTimeout(timer.current);
      // One taken out of the menu itself: that stays until it is let go.
      else if (!now.current.inner) soon(DRAG_SHUT_MS, shut);
    };
    window.addEventListener('dragenter', onEnter, true);
    return () => window.removeEventListener('dragenter', onEnter, true);
  }, [open, carried]);

  // Let go of somewhere else, or not at all.
  useEffect(() => {
    if (held) return;
    const { mode: was, inner, before } = now.current;
    now.current.inner = false;
    if (was === 'shut') return;
    if (was === 'drag') {
      if (!inner) return shut();
      setAt(before);
      go('look');
    }
    if (inner) {
      // Nothing says where the pointer is until it moves.
      now.current.over = false;
      leave(SHUT_MS);
    }
  }, [held]);

  // The dust, once what it is about is drawn.
  useLayoutEffect(() => {
    if (landing && panel.current) return starLanding(panel.current, landing);
  }, [landing]);

  /** A place for what is dragged. */
  const choose = (place: Place) => {
    if (now.current.mode !== 'drag') {
      if (latest.current) settle();
      now.current.before = now.current.at;
      go('drag');
    }
    setAt(place);
  };

  const drop = (e: DragEvent) => {
    if (!held || now.current.mode !== 'drag') return;
    e.preventDefault();
    clearTimeout(timer.current);
    const place = now.current.at;
    const { assets, folders, tags } = useGenStore.getState();
    const [first] = held;
    const path = file && !dragging ? fileOfAsset(file) : undefined;
    const has = inPlace(place, folders, tags);
    const count = place === NEW_FOLDER ? 0 : (countPlaces(assets, folders, tags).get(place) ?? 0);
    const more = path || place === NEW_FOLDER || held.some((a) => !has(a));
    const tag = tagAt(place, tags)?.name;
    const as: AssetInfo = { ...first, starred: place === 'starred', folder: place === 'starred' || tag ? null : place, ...(tag ? { tags: [tag] } : {}) };
    const mine = ++now.current.seq;
    const next: Landed = {
      ids: held.map((a) => a.id),
      ...(path ? { file: { as, id: null } } : {}),
      ...(place === NEW_FOLDER ? { folder: { id: null, name: null } } : {}),
    };
    latest.current = next;
    now.current.typed = null;
    setLanded(next);
    setNaming(place === NEW_FOLDER);
    setLanding({ id: first.id, place, at: { x: e.clientX, y: e.clientY }, ratio: first.kind === 'audio' ? 1 : assetRatio(first), thumb: first.thumb, was: more ? (count ? count.toLocaleString('en') : '') : null });
    now.current.until = Date.now() + LANDING_MS;
    now.current.over = false;
    now.current.inner = false;
    go('look');
    leave(LANDED_MS);

    /** For as long as this is what was let go last. */
    const change = (to: (was: Landed) => Landed | null) => {
      if (now.current.seq !== mine || !latest.current) return;
      latest.current = to(latest.current);
      setLanded(latest.current);
    };
    void library
      .put(path ? { file: path } : held, place, {
        folder: (id) => {
          change((was) => ({ ...was, folder: { id, name: was.folder?.name ?? null } }));
          // Typed before there was anything to call by it.
          if (now.current.seq === mine && now.current.typed) name(id, now.current.typed);
        },
        there: (id) => change((was) => (was.file ? { ...was, file: { ...was.file, id } } : was)),
      })
      .then((done) => {
        if (done || now.current.seq !== mine) return;
        // It could not be: what stood for it goes again.
        change((was) => (was.file?.id === null || was.folder ? null : was));
        setNaming(false);
        if (now.current.at === NEW_FOLDER) setAt('starred');
      });
  };

  /** The new folder's own name, seen at once. */
  const name = (id: string, called: string) => {
    void library.renameFolder(id, called).then((done) => {
      if (done || !latest.current?.folder) return;
      latest.current = { ...latest.current, folder: { ...latest.current.folder, name: null } };
      setLanded(latest.current);
    });
  };
  const onName = (called: string | null) => {
    setNaming(false);
    const folder = latest.current?.folder;
    if (!called || !folder || !naming) return;
    now.current.typed = called;
    latest.current = { ...latest.current!, folder: { ...folder, name: called } };
    setLanded(latest.current);
    if (folder.id) name(folder.id, called);
  };

  /** It can be let go here. Said as it comes upon something too: Safari asks nothing more of a pointer that is still. */
  const accept = (e: DragEvent) => {
    if (!held || (now.current.inner && now.current.mode !== 'drag')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (now.current.mode !== 'drag') choose('starred');
  };

  return {
    panel,
    open,
    shut,
    calls: carried,
    /** Let go now, it is starred. */
    takes: mode === 'drag' && at === 'starred',
    onButton: () => held && choose('starred'),
    shows: { at, onAt: (place: Place) => (held ? choose(place) : setAt(place)), drag: mode === 'drag' ? held : null, carried: held, landed, onName: naming ? onName : null },
    /** On the button's wrapper: what happens in the menu comes through here too, which is inside it for React. */
    events: {
      onMouseEnter: () => {
        now.current.over = true;
        if (held) return;
        if (now.current.mode !== 'shut') return clearTimeout(timer.current);
        if (shown) return;
        soon(OPEN_MS, () => {
          if (latest.current) settle();
          go('look');
        });
      },
      onMouseLeave: () => {
        now.current.over = false;
        if (held) return;
        if (now.current.mode !== 'shut') leave(SHUT_MS);
        else if (latest.current) soon(GONE_MS, settle);
        else clearTimeout(timer.current);
      },
      // After a drag, one that is still in here has not entered it.
      onMouseMove: () => {
        if (held || now.current.over) return;
        now.current.over = true;
        if (now.current.mode !== 'shut') clearTimeout(timer.current);
      },
      // Before the tile keeps it to itself.
      onDragStartCapture: () => {
        now.current.inner = true;
      },
      onDragEnter: accept,
      onDragOver: accept,
      onDrop: drop,
    },
  };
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
