import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Box, Group, Loader, Menu, Text, Tree, mergeAsyncChildren, useTree } from '@mantine/core';
import type { TreeDragDropPayload, TreeNodeData } from '@mantine/core';
import { IconChevronRight, IconFile, IconFolder, IconFolderOpen } from '@tabler/icons-react';
import type { TreeEntry } from '@lines/shared';
import { useStore } from '../store';
import { copyPath, createPath, deletePaths, fetchTree, movePath } from '../lib/files';
import { ConfirmModal } from './ConfirmModal';

interface FileTreeProps {
  /** Absolute directory the tree is rooted at (the project path). */
  root: string;
  onFileClick: (absPath: string) => void;
  /** Absolute path of the file to highlight, if any. */
  selectedPath?: string | null;
  /** Offer the right-click menu (new, rename, delete, cut/copy/paste, …), the
   *  editing keys and drag-to-move. Owner only. */
  canEdit?: boolean;
  /** A header row above the tree (a multi-root project's root name). */
  header?: ReactNode;
}

type CreateType = 'file' | 'dir';

const LEVEL_OFFSET = 14;
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';

function toNodes(parent: string, entries: TreeEntry[]): TreeNodeData[] {
  return entries.map((e) => ({
    value: parent === '/' ? `/${e.name}` : `${parent}/${e.name}`,
    label: e.name,
    // `nodeProps` is Mantine's passthrough bag; the ignore mark rides along so
    // the toggle below is a filter over data already in hand, not a refetch.
    nodeProps: { ignored: e.ignored === true },
    ...(e.type === 'dir' && { hasChildren: true }),
  }));
}

/** The tree minus its gitignored entries (and, with them, their subtrees). */
function withoutIgnored(nodes: TreeNodeData[]): TreeNodeData[] {
  return nodes
    .filter((n) => !n.nodeProps?.ignored)
    .map((n) => (n.children ? { ...n, children: withoutIgnored(n.children) } : n));
}

function findNode(nodes: TreeNodeData[], value: string): TreeNodeData | undefined {
  for (const node of nodes) {
    if (node.value === value) return node;
    if (node.children && value.startsWith(node.value + '/')) return findNode(node.children, value);
  }
  return undefined;
}

/** Whether `value`'s children have already been loaded into the tree data. */
function hasLoadedChildren(nodes: TreeNodeData[], value: string): boolean {
  return Array.isArray(findNode(nodes, value)?.children);
}

/** A refetched listing that keeps the subtrees already loaded under it, so a
 *  refresh after an edit does not collapse open folders. */
function keepLoaded(fresh: TreeNodeData[], old: TreeNodeData[] | undefined): TreeNodeData[] {
  const prev = new Map((old ?? []).map((n) => [n.value, n]));
  return fresh.map((n) => {
    const children = prev.get(n.value)?.children;
    return children ? { ...n, children } : n;
  });
}

/** Every row on screen, top to bottom: what a Shift-click range runs over. */
function flatten(nodes: TreeNodeData[], expanded: Record<string, boolean>, out: string[] = []): string[] {
  for (const node of nodes) {
    out.push(node.value);
    if (node.children && expanded[node.value]) flatten(node.children, expanded, out);
  }
  return out;
}

function parentOf(value: string): string {
  const i = value.lastIndexOf('/');
  return i <= 0 ? '/' : value.slice(0, i);
}

function baseName(value: string): string {
  return value.slice(value.lastIndexOf('/') + 1);
}

function join(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

/** `p` is `base` or somewhere below it. */
function isAtOrUnder(base: string, p: string): boolean {
  return p === base || p.startsWith(base + '/');
}

/** Only the outermost of `paths`: a folder covers whatever inside it is also picked. */
function outermost(paths: string[]): string[] {
  const unique = [...new Set(paths)];
  return unique.filter((p) => !unique.some((o) => o !== p && isAtOrUnder(o, p)));
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Inline name field — a new entry's name, or a rename. Built like a tree row
 * (same padding, icon column and type size) so the name is typed where the
 * entry is, and nothing shifts. Enter submits, Esc/blur cancels.
 */
function NameInput({
  type,
  indent,
  initialValue = '',
  error,
  busy,
  onSubmit,
  onCancel,
}: {
  type: CreateType;
  indent: number;
  initialValue?: string;
  error: string | null;
  busy: boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // Focused a frame late: the menu that opened this is still closing, and
  // focusing during its teardown would lose the focus (and blur-cancel).
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const input = ref.current;
      if (!input) return;
      input.focus();
      // A rename selects the name without its extension, as editors do.
      const dot = type === 'file' ? initialValue.lastIndexOf('.') : -1;
      input.setSelectionRange(0, dot > 0 ? dot : initialValue.length);
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Group
      gap={4}
      wrap="nowrap"
      py={2}
      pr={4}
      style={{ paddingInlineStart: indent, position: 'relative' }}
      onClick={(e) => e.stopPropagation()}
      // The tree's items handle arrows and Space; typing here must not move them.
      onKeyDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {type === 'file' ? (
        <IconFile size={14} style={{ flexShrink: 0, marginLeft: 16 }} />
      ) : (
        <IconFolder size={14} style={{ flexShrink: 0, marginLeft: 16 }} />
      )}
      <input
        ref={ref}
        className="lines-tree-input"
        aria-label={type === 'file' ? 'File name' : 'Folder name'}
        aria-invalid={error ? true : undefined}
        defaultValue={initialValue}
        spellCheck={false}
        autoComplete="off"
        readOnly={busy}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onSubmit(e.currentTarget.value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        onBlur={() => {
          if (!busy) onCancel();
        }}
      />
      {busy && <Loader size={10} />}
      {error && (
        // Floats over the rows below rather than pushing them down.
        <Text size="xs" className="lines-tree-input-error" style={{ insetInlineStart: indent + 34 }}>
          {error}
        </Text>
      )}
    </Group>
  );
}

/** Lazily loading project file tree; each directory is fetched on first expand. */
export function FileTree({ root, onFileClick, selectedPath, canEdit, header }: FileTreeProps) {
  const hideIgnored = useStore((s) => s.hideIgnored);
  const clipboard = useStore((s) => s.fileClipboard);
  const treeChange = useStore((s) => s.treeChange);
  const treeId = useId();
  const [data, setData] = useState<TreeNodeData[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Controlled expanded state: reveal uses functional updates so sequential
  // ancestor expansions accumulate instead of clobbering one another.
  const [expandedState, setExpandedState] = useState<Record<string, boolean>>({});
  // Mirror of `data` for synchronous reads inside the async reveal loop.
  const dataRef = useRef<TreeNodeData[]>(data);
  dataRef.current = data;

  // Selected rows (Cmd/Ctrl-click toggles, Shift-click extends from `anchor`);
  // the open file's row when nothing else was picked.
  const [selection, setSelection] = useState<string[]>(selectedPath ? [selectedPath] : []);
  const anchorRef = useRef<string | null>(selectedPath ?? null);
  useEffect(() => {
    if (!selectedPath) return;
    setSelection((s) => (s.includes(selectedPath) ? s : [selectedPath]));
    anchorRef.current = selectedPath;
  }, [selectedPath]);

  const tree = useTree({
    selectedState: selection,
    expandedState,
    onExpandedStateChange: setExpandedState,
    onLoadChildren: async (value) => {
      const entries = await fetchTree(value);
      setData((d) => mergeAsyncChildren(d, value, toNodes(value, entries)));
    },
  });

  // Load, merge, and expand every ancestor directory of `filePath` in order,
  // so a nested file is revealed. Sequential so each parent exists before its
  // child is merged.
  const revealPath = useCallback(
    async (filePath: string, isCancelled: () => boolean) => {
      const segments = filePath.slice(root.length + 1).split('/').slice(0, -1);
      let dir = root;
      for (const seg of segments) {
        dir = `${dir}/${seg}`;
        const parent = dir;
        // Already-loaded dirs need no re-fetch/merge — that would swap `data`
        // identity and make the whole tree flicker. Only ensure it's expanded.
        if (hasLoadedChildren(dataRef.current, parent)) {
          setExpandedState((e) => (e[parent] ? e : { ...e, [parent]: true }));
          continue;
        }
        try {
          const entries = await fetchTree(parent);
          if (isCancelled()) return;
          setData((d) => mergeAsyncChildren(d, parent, toNodes(parent, entries)));
          setExpandedState((e) => (e[parent] ? e : { ...e, [parent]: true }));
        } catch {
          return;
        }
      }
    },
    [root],
  );

  const revealedRef = useRef<string | null>(null);

  // Load the root, then reveal the initially-selected file.
  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    (async () => {
      try {
        const rootEntries = await fetchTree(root);
        if (cancelled) return;
        setData(toNodes(root, rootEntries));
      } catch (err) {
        if (!cancelled) setError(message(err));
        return;
      }
      revealedRef.current = selectedPath ?? null;
      if (selectedPath && selectedPath.startsWith(root + '/')) {
        await revealPath(selectedPath, isCancelled);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  // Reveal a newly-selected file without reloading the whole tree.
  useEffect(() => {
    if (!selectedPath || !selectedPath.startsWith(root + '/')) return;
    if (revealedRef.current === selectedPath) return;
    revealedRef.current = selectedPath;
    let cancelled = false;
    void revealPath(selectedPath, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [selectedPath, root, revealPath]);

  // Scroll the selected file's row into view once it is rendered: the reveal
  // above may finish later (a directory fetch), so this re-checks as the tree
  // loads and expands. Once per selection, so a later refresh never undoes the
  // user's own scrolling; `nearest` leaves a visible row where it is.
  const wrapperRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedPath || scrolledRef.current === selectedPath) return;
    const el = wrapperRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(selectedPath)}"]`);
    if (!el || el.offsetParent === null) return;
    el.scrollIntoView({ block: 'nearest' });
    scrolledRef.current = selectedPath;
  }, [selectedPath, data, expandedState]);

  /** Refetch one directory's listing in place (the root included). */
  const refreshDir = useCallback(
    async (dir: string) => {
      const entries = await fetchTree(dir);
      setData((d) =>
        dir === root
          ? keepLoaded(toNodes(root, entries), d)
          : mergeAsyncChildren(d, dir, keepLoaded(toNodes(dir, entries), findNode(d, dir)?.children)),
      );
    },
    [root],
  );

  /** Refetch the folders an edit touched — the ones this tree shows — and tell
   *  the other open trees to do the same. Shallowest first. */
  const refreshDirs = useCallback(
    async (dirs: string[]) => {
      const unique = [...new Set(dirs)].sort((a, b) => a.length - b.length);
      for (const dir of unique) {
        if (dir !== root && !hasLoadedChildren(dataRef.current, dir)) continue;
        await refreshDir(dir).catch(() => {});
      }
      useStore.getState().noteTreeChanged(unique, treeId);
    },
    [root, refreshDir, treeId],
  );

  // Another tree's edit: refetch whatever of it this tree shows.
  useEffect(() => {
    if (!treeChange || treeChange.origin === treeId) return;
    for (const dir of treeChange.dirs) {
      if (dir !== root && !hasLoadedChildren(dataRef.current, dir)) continue;
      void refreshDir(dir).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeChange]);

  const isDir = (value: string) => value === root || !!findNode(dataRef.current, value)?.hasChildren;
  /** Where something dropped or pasted onto `value` goes: into it, or beside it. */
  const folderFor = (value: string | null) => (value === null ? root : isDir(value) ? value : parentOf(value));

  const [opError, setOpError] = useState<string | null>(null);
  const fail = (err: unknown) => setOpError(message(err));

  // --- Inline name field: creating something, or renaming `renaming`. ---
  const [creating, setCreating] = useState<{ parent: string; type: CreateType } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);

  const stopNaming = () => {
    setCreating(null);
    setRenaming(null);
    setNameError(null);
  };

  const startCreate = (parent: string, type: CreateType) => {
    stopNaming();
    setCreating({ parent, type });
    if (parent === root) return;
    setExpandedState((e) => (e[parent] ? e : { ...e, [parent]: true }));
    if (!hasLoadedChildren(dataRef.current, parent)) void refreshDir(parent).catch(() => {});
  };

  const startRename = (value: string) => {
    if (value === root) return;
    stopNaming();
    setRenaming(value);
  };

  /** Moved paths take their expanded folders with them. */
  const moveExpanded = (from: string, to: string) =>
    setExpandedState((e) =>
      Object.fromEntries(Object.entries(e).map(([k, v]) => [isAtOrUnder(from, k) ? to + k.slice(from.length) : k, v])),
    );
  const dropExpanded = (paths: string[]) =>
    setExpandedState((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !paths.some((p) => isAtOrUnder(p, k)))));

  /** Select (and reveal) what an edit produced. */
  const land = async (paths: string[]) => {
    setSelection(paths);
    anchorRef.current = paths[paths.length - 1] ?? null;
    for (const p of paths) await revealPath(p, () => false);
  };

  const submitName = async (raw: string) => {
    // Slashes in a name make intermediate folders (`src/util/x.ts`).
    const name = raw.trim().replace(/^\/+|\/+$/g, '');
    if (!name) return stopNaming();
    if (renaming) {
      const src = renaming;
      const dest = join(parentOf(src), name);
      if (dest === src) return stopNaming();
      if (!useStore.getState().confirmDiscardUnder([src])) return stopNaming();
      setNameBusy(true);
      try {
        await movePath(src, dest);
      } catch (err) {
        setNameError(message(err));
        return;
      } finally {
        setNameBusy(false);
      }
      stopNaming();
      useStore.getState().retargetFilePaths(src, dest);
      moveExpanded(src, dest);
      await refreshDirs([parentOf(src)]);
      await land([dest]);
      return;
    }
    if (!creating) return;
    const { parent, type } = creating;
    const target = join(parent, name);
    setNameBusy(true);
    try {
      await createPath(target, type);
    } catch (err) {
      setNameError(message(err));
      return;
    } finally {
      setNameBusy(false);
    }
    stopNaming();
    await refreshDirs([parent]);
    // A nested name's new folders load and open on the way down.
    await revealPath(type === 'dir' ? `${target}/` : target, () => false);
    if (type === 'file') onFileClick(target);
    else await land([target]);
  };

  // --- Delete: confirm, to the Trash; a permanent delete only without one. ---
  const [deleting, setDeleting] = useState<{ paths: string[]; permanent: boolean } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const requestDelete = (paths: string[]) => {
    const targets = outermost(paths.filter((p) => p !== root));
    if (!targets.length || !useStore.getState().confirmDiscardUnder(targets)) return;
    setDeleting({ paths: targets, permanent: false });
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      const result = await deletePaths(deleting.paths, deleting.permanent);
      if (result === 'noTrash') {
        setDeleting({ ...deleting, permanent: true });
        return;
      }
    } catch (err) {
      setDeleting(null);
      fail(err);
      return;
    } finally {
      setDeleteBusy(false);
    }
    const gone = deleting.paths;
    setDeleting(null);
    const store = useStore.getState();
    store.dropFilePaths(gone);
    const clip = store.fileClipboard;
    if (clip) {
      const kept = clip.paths.filter((p) => !gone.some((g) => isAtOrUnder(g, p)));
      store.setFileClipboard(kept.length ? { ...clip, paths: kept } : null);
    }
    dropExpanded(gone);
    setSelection((s) => s.filter((p) => !gone.some((g) => isAtOrUnder(g, p))));
    await refreshDirs(gone.map(parentOf));
  };

  // --- Moving (drag, cut/paste) and copying (copy/paste, duplicate). ---
  const moveInto = async (paths: string[], folder: string) => {
    const sources = outermost(paths).filter((p) => p !== root && parentOf(p) !== folder);
    if (!sources.length) return;
    if (!useStore.getState().confirmDiscardUnder(sources)) return;
    const landed: string[] = [];
    try {
      for (const src of sources) {
        const dest = await movePath(src, join(folder, baseName(src)));
        useStore.getState().retargetFilePaths(src, dest);
        moveExpanded(src, dest);
        landed.push(dest);
      }
    } catch (err) {
      fail(err);
    }
    await refreshDirs([folder, ...sources.map(parentOf)]);
    if (landed.length) await land(landed);
  };

  const copyInto = async (paths: string[], folder: string | null) => {
    const landed: string[] = [];
    const sources = outermost(paths);
    try {
      // `folder` null: duplicate, each beside itself.
      for (const src of sources) {
        landed.push(await copyPath(src, folder === null ? src : join(folder, baseName(src)), { unique: true }));
      }
    } catch (err) {
      fail(err);
    }
    await refreshDirs(folder === null ? sources.map(parentOf) : [folder]);
    if (landed.length) await land(landed);
  };

  const paste = async (folder: string) => {
    const clip = useStore.getState().fileClipboard;
    if (!clip) return;
    if (clip.mode === 'cut') {
      useStore.getState().setFileClipboard(null);
      await moveInto(clip.paths, folder);
    } else {
      await copyInto(clip.paths, folder);
    }
  };

  const copyPaths = (paths: string[], relative: boolean) => {
    const text = paths
      .map((p) => (relative ? (p === root ? '.' : p.startsWith(root + '/') ? p.slice(root.length + 1) : p) : p))
      .join('\n');
    void navigator.clipboard.writeText(text).catch(fail);
  };

  // --- Selection ---
  const visible = useMemo(() => (hideIgnored ? withoutIgnored(data) : data), [data, hideIgnored]);

  /** What an action on `value` covers: the whole selection when `value` is in it. */
  const targetsOf = (value: string | null): string[] =>
    value === null ? [] : selection.includes(value) ? selection : [value];

  const clickRow = (e: MouseEvent, value: string, hasChildren: boolean, toggle: (e: MouseEvent) => void) => {
    if (e.metaKey || e.ctrlKey) {
      e.stopPropagation();
      setSelection((s) => (s.includes(value) ? s.filter((v) => v !== value) : [...s, value]));
      anchorRef.current = value;
      return;
    }
    if (e.shiftKey && anchorRef.current) {
      e.stopPropagation();
      const order = flatten(visible, expandedState);
      const a = order.indexOf(anchorRef.current);
      const b = order.indexOf(value);
      if (a >= 0 && b >= 0) {
        setSelection(order.slice(Math.min(a, b), Math.max(a, b) + 1));
        return;
      }
    }
    toggle(e);
    setSelection([value]);
    anchorRef.current = value;
    if (!hasChildren) onFileClick(value);
  };

  // --- Context menu ---
  // `target` null is the tree itself (its root): right-click on empty space.
  const [menu, setMenu] = useState<{ x: number; y: number; target: string | null } | null>(null);

  const openMenu = (e: MouseEvent, target: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (target !== null && !selection.includes(target)) {
      setSelection([target]);
      anchorRef.current = target;
    }
    setMenu({ x: e.clientX, y: e.clientY, target });
  };

  const menuTargets = menu ? targetsOf(menu.target) : [];
  const menuFolder = menu ? folderFor(menu.target) : root;
  const runMenu = (fn: () => unknown) => () => {
    setMenu(null);
    setOpError(null);
    void fn();
  };

  // --- Keys, on whichever row has focus ---
  const onKeyDown = (e: KeyboardEvent) => {
    if (!canEdit || (e.target as HTMLElement).tagName === 'INPUT') return;
    const focused = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]')?.dataset.value ?? null;
    if (!focused) return;
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    const targets = targetsOf(focused);
    const key = e.key.toLowerCase();
    let handled = true;
    if (e.key === 'F2' || (e.key === 'Enter' && !mod && !e.shiftKey)) startRename(focused);
    else if (e.key === 'Delete' || (e.key === 'Backspace' && mod)) requestDelete(targets);
    else if (mod && key === 'c') useStore.getState().setFileClipboard({ paths: targets, mode: 'copy' });
    else if (mod && key === 'x') useStore.getState().setFileClipboard({ paths: targets, mode: 'cut' });
    else if (mod && key === 'v') void paste(folderFor(focused));
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // --- Drag to move ---
  const dragRef = useRef<string | null>(null);
  const draggedSet = (dragged: string) => targetsOf(dragged);
  /** Where a drop onto `target` lands: into a folder row, beside a file row. */
  const dropFolder = ({ targetNode, position }: Pick<TreeDragDropPayload, 'targetNode' | 'position'>) =>
    position === 'inside' ? targetNode : parentOf(targetNode);
  const canDropInto = (dragged: string, folder: string) => {
    const items = draggedSet(dragged);
    return items.every((p) => !isAtOrUnder(p, folder)) && items.some((p) => parentOf(p) !== folder);
  };

  // The tree's own empty space (and header) takes a drop into the root. Not a
  // row's: a row that refuses a drop lets the event bubble up to here.
  const onRow = (e: DragEvent) => !!(e.target as HTMLElement).closest('[role=treeitem]');
  const rootDragOver = (e: DragEvent) => {
    if (!canEdit || !dragRef.current || onRow(e) || !canDropInto(dragRef.current, root)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const rootDrop = (e: DragEvent) => {
    const dragged = dragRef.current;
    if (!canEdit || !dragged || onRow(e) || !canDropInto(dragged, root)) return;
    e.preventDefault();
    dragRef.current = null;
    void moveInto(draggedSet(dragged), root);
  };

  if (error) {
    return (
      <Text size="xs" c="red" p="sm">
        {error}
      </Text>
    );
  }

  const cut = clipboard?.mode === 'cut' ? clipboard.paths : [];
  const hint = (keys: string) => (
    <Text span fz={10} c="dimmed">
      {keys}
    </Text>
  );

  return (
    <Box
      ref={wrapperRef}
      onContextMenu={canEdit ? (e) => openMenu(e, null) : undefined}
      onKeyDown={onKeyDown}
      onDragOver={rootDragOver}
      onDrop={rootDrop}
    >
      {header && (
        <Box px={6} pt={6}>
          {header}
        </Box>
      )}
      {opError && (
        <Text size="xs" c="red" px={6} py={2} onClick={() => setOpError(null)} style={{ cursor: 'pointer' }}>
          {opError}
        </Text>
      )}
      {creating?.parent === root && (
        <NameInput
          type={creating.type}
          indent={0}
          error={nameError}
          busy={nameBusy}
          onSubmit={submitName}
          onCancel={stopNaming}
        />
      )}
      <Tree
        data={visible}
        tree={tree}
        levelOffset={LEVEL_OFFSET}
        {...(canEdit && {
          onDragDrop: (payload: TreeDragDropPayload) => {
            dragRef.current = null;
            void moveInto(draggedSet(payload.draggedNode), dropFolder(payload));
          },
          allowDrop: (payload: TreeDragDropPayload) => canDropInto(payload.draggedNode, dropFolder(payload)),
        })}
        renderNode={({ node, level, expanded, hasChildren, isLoading, elementProps }) => {
          const type: CreateType = hasChildren ? 'dir' : 'file';
          const createHere = creating !== null && creating.parent === node.value;
          if (renaming === node.value) {
            return (
              <NameInput
                type={type}
                indent={(level - 1) * LEVEL_OFFSET}
                initialValue={String(node.label ?? '')}
                error={nameError}
                busy={nameBusy}
                onSubmit={submitName}
                onCancel={stopNaming}
              />
            );
          }
          // Dot-entries and gitignored ones are listed like anything else but sit
          // back visually, the way an editor greys what it does not expect you to
          // browse. (An ignored node only renders at all with the toggle off.)
          const dimmed =
            String(node.label ?? '').startsWith('.') ||
            node.nodeProps?.ignored === true ||
            cut.some((p) => isAtOrUnder(p, node.value));
          return (
            <>
              <Group
                gap={4}
                wrap="nowrap"
                py={2}
                {...elementProps}
                className={`${elementProps.className ?? ''} lines-tree-row`}
                data-path={node.value}
                onContextMenu={canEdit ? (e) => openMenu(e, node.value) : undefined}
                onDragStart={(e) => {
                  dragRef.current = node.value;
                  (elementProps as { onDragStart?: (e: DragEvent) => void }).onDragStart?.(e);
                }}
                onDragEnd={(e) => {
                  dragRef.current = null;
                  (elementProps as { onDragEnd?: (e: DragEvent) => void }).onDragEnd?.(e);
                }}
                style={{
                  ...elementProps.style,
                  borderRadius: 6,
                  opacity: dimmed ? 0.55 : undefined,
                  background: elementProps['data-selected'] ? 'var(--mantine-color-default-hover)' : undefined,
                }}
                onClick={(e) => clickRow(e, node.value, hasChildren, elementProps.onClick)}
              >
                {hasChildren ? (
                  <>
                    <IconChevronRight
                      size={12}
                      style={{
                        flexShrink: 0,
                        transform: expanded ? 'rotate(90deg)' : undefined,
                        transition: 'transform 120ms',
                      }}
                    />
                    {expanded ? (
                      <IconFolderOpen size={14} style={{ flexShrink: 0 }} />
                    ) : (
                      <IconFolder size={14} style={{ flexShrink: 0 }} />
                    )}
                  </>
                ) : (
                  <IconFile size={14} style={{ flexShrink: 0, marginLeft: 16 }} />
                )}
                <Text size="sm" truncate style={{ flex: 1, minWidth: 0 }}>
                  {node.label}
                </Text>
                {isLoading && <Loader size={10} />}
              </Group>
              {createHere && (
                <NameInput
                  type={creating.type}
                  indent={level * LEVEL_OFFSET}
                  error={nameError}
                  busy={nameBusy}
                  onSubmit={submitName}
                  onCancel={stopNaming}
                />
              )}
            </>
          );
        }}
      />
      {canEdit && (
        <Menu
          opened={menu !== null}
          onChange={(o) => {
            if (!o) setMenu(null);
          }}
          position="bottom-start"
          offset={2}
          returnFocus={false}
          withinPortal
          width={200}
          classNames={{ dropdown: 'lines-tree-menu' }}
        >
          <Menu.Target>
            <div
              style={{
                position: 'fixed',
                left: menu?.x ?? 0,
                top: menu?.y ?? 0,
                width: 0,
                height: 0,
                pointerEvents: 'none',
              }}
            />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={runMenu(() => startCreate(menuFolder, 'file'))}>New File…</Menu.Item>
            <Menu.Item onClick={runMenu(() => startCreate(menuFolder, 'dir'))}>New Folder…</Menu.Item>
            <Menu.Divider />
            {menuTargets.length > 0 && (
              <>
                <Menu.Item
                  rightSection={hint(`${MOD}X`)}
                  onClick={runMenu(() => useStore.getState().setFileClipboard({ paths: menuTargets, mode: 'cut' }))}
                >
                  Cut
                </Menu.Item>
                <Menu.Item
                  rightSection={hint(`${MOD}C`)}
                  onClick={runMenu(() => useStore.getState().setFileClipboard({ paths: menuTargets, mode: 'copy' }))}
                >
                  Copy
                </Menu.Item>
              </>
            )}
            <Menu.Item rightSection={hint(`${MOD}V`)} disabled={!clipboard} onClick={runMenu(() => paste(menuFolder))}>
              Paste
            </Menu.Item>
            {menuTargets.length > 0 && (
              <Menu.Item onClick={runMenu(() => copyInto(menuTargets, null))}>Duplicate</Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item onClick={runMenu(() => copyPaths(menuTargets.length ? menuTargets : [root], false))}>
              Copy Path
            </Menu.Item>
            <Menu.Item onClick={runMenu(() => copyPaths(menuTargets.length ? menuTargets : [root], true))}>
              Copy Relative Path
            </Menu.Item>
            {menuTargets.length > 0 && (
              <>
                <Menu.Divider />
                <Menu.Item
                  rightSection={hint('F2')}
                  disabled={menuTargets.length !== 1}
                  onClick={runMenu(() => startRename(menuTargets[0]))}
                >
                  Rename…
                </Menu.Item>
                <Menu.Item
                  rightSection={hint(IS_MAC ? '⌘⌫' : 'Del')}
                  onClick={runMenu(() => requestDelete(menuTargets))}
                >
                  Delete
                </Menu.Item>
              </>
            )}
          </Menu.Dropdown>
        </Menu>
      )}
      <ConfirmModal
        opened={deleting !== null}
        title={deleting?.permanent ? 'Delete permanently?' : 'Move to Trash?'}
        message={(() => {
          if (!deleting) return '';
          const what =
            deleting.paths.length === 1 ? `“${baseName(deleting.paths[0])}”` : `${deleting.paths.length} items`;
          return deleting.permanent
            ? `This machine has no Trash to move ${what} to. Delete permanently? This cannot be undone.`
            : `Move ${what} to the Trash? You can restore from there.`;
        })()}
        confirmLabel={deleting?.permanent ? 'Delete permanently' : 'Move to Trash'}
        confirmColor="red"
        confirmLoading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </Box>
  );
}
