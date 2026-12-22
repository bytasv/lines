import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { AppShell, Box, Burger, Button, Center, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { IconCloudOff, IconMessageChatbot } from '@tabler/icons-react';
import { selectSidebarMode, useStore } from './store';
import { inProject } from './lib/machines';
import { Sidebar } from './components/Sidebar';
import { SessionView } from './components/SessionView';
import { KubiHosts } from './components/KubiPane';
import { ProjectTabs } from './components/ProjectTabs';
import { MachineRail } from './components/MachineRail';
import { SessionTabs } from './components/SessionTabs';
import { SidebarEdge } from './components/SidebarEdge';
import { ConnectionBanner } from './components/ConnectionBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SkewBanner } from './components/SkewBanner';
import { WorkerBanner } from './components/WorkerBanner';
import { UpdateBanner } from './components/UpdateBanner';
import { DesktopUpdateWhatsNew } from './components/WhatsNewModal';
import { ProjectPicker } from './components/ProjectPicker';
import { WorkflowEditor } from './components/workflow/WorkflowEditor';
import type { WorkflowEditorView } from './components/workflow/WorkflowEditor';
import { LoginModal } from './components/LoginModal';
import { OpenaiLoginModal } from './components/OpenaiLoginModal';
import { GuardAllowlistReviewModal } from './components/GuardAllowlistReviewModal';
import { McpConnectionsReviewModal } from './components/McpConnectionsReviewModal';
import { MemoryReviewModal } from './components/MemoryReviewModal';
import { FilePalette } from './components/FilePalette';
import { DocsPage } from './components/docs/DocsPage';
import { useIsPhone } from './lib/layout';
import { isDesktop, overlayOpen } from './lib/platform';
import { send } from './ws';

/**
 * The two editor surfaces reachable from here, split out of the entry chunk.
 *
 * Monaco is several megabytes, and a static import anywhere in this graph puts
 * all of it in front of the first paint — for every screen, including the ones
 * with no editor on them. Lazy, they are fetched when a file or a diff is
 * actually opened. Each of these modules imports `lib/monacoSetup` itself, so
 * the CDN override still runs before the editor mounts.
 */
const FilesView = lazy(() => import('./components/FilesView').then((m) => ({ default: m.FilesView })));
const FileTabPane = lazy(() => import('./components/FilesView').then((m) => ({ default: m.FileTabPane })));
const SearchPreviewView = lazy(() =>
  import('./components/FilesView').then((m) => ({ default: m.SearchPreviewView })),
);
const MonacoPreviewModal = lazy(() =>
  import('./components/MonacoPreviewModal').then((m) => ({ default: m.MonacoPreviewModal })),
);
/** Shown when one of the above cannot be fetched or fails to render. */
const FILE_VIEW_FAILED = 'This file view failed to load';

// The visible bar, and the header box it sits in: in a standalone iOS app the
// header also reaches up under the status bar.
const HEADER_BAR = 56;
const HEADER_HEIGHT = `calc(${HEADER_BAR}px + var(--lines-safe-top))`;
/**
 * The desktop shell's header is the session tab strip. The tabs sit at its
 * bottom, opening into the card; the rest is air above them.
 */
const TAB_BAR = 54;
const TAB_BAR_HEIGHT = `calc(${TAB_BAR}px + var(--lines-safe-top))`;
/** The desktop shell's machine rail, always shown left of the projects panel. */
const RAIL_WIDTH = 68;
/**
 * Space between the rail and the projects panel's content. Part of the panel,
 * so it folds away with it; the panel's own width (`sidebarWidth`) excludes it.
 */
const PANEL_GUTTER = 8;
const SIDEBAR_MIN = 280;
const SIDEBAR_MAX = 560;
const SIDEBAR_STORAGE_KEY = 'sidebarWidth';
/** Desktop only, per device: the projects panel hidden (⌘B, the edge button). */
const SIDEBAR_COLLAPSED_KEY = 'lines.sidebarCollapsed';

function clampSidebar(w: number) {
  // The viewport is the real upper bound. `window.innerWidth` is read per call
  // rather than captured: a phone rotates, and a desktop window is resized.
  const max = Math.min(SIDEBAR_MAX, Math.max(240, window.innerWidth - 48));
  return Math.min(max, Math.max(Math.min(SIDEBAR_MIN, max), w));
}

export function App() {
  // Subscribed to as a boolean so the lazy chunk is requested when a preview is
  // opened and not before — mounting the modal unconditionally would fetch
  // Monaco on every boot, which is the thing this split exists to avoid.
  const previewOpen = useStore((s) => s.filePreview !== null);
  // An unsaved edit lives only in its editor's state; closing or reloading the
  // tab would drop it without a word.
  const hasUnsavedFiles = useStore((s) => Object.keys(s.dirtyFiles).length > 0);
  useEffect(() => {
    if (!hasUnsavedFiles) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedFiles]);
  // The desktop shell's Cmd+W asks the page to close the visible tab before it
  // falls back to closing the window. Nothing calls this in a browser.
  useEffect(() => {
    window.__linesCloseVisibleTab = () => useStore.getState().closeVisibleTab();
    return () => {
      delete window.__linesCloseVisibleTab;
    };
  }, []);
  return (
    <>
      <Routes>
        {/* Ranked by specificity in v7, but ordered here to document the intent. */}
        <Route path="/docs/*" element={<DocsPage />} />
        <Route path="/session/:sessionId" element={<Shell />} />
        <Route path="*" element={<Shell />} />
      </Routes>
      {/* Global overlays live outside the routes: the documentation reader opens
          source previews and the sign-in modal too, and they are portalled, so
          AppShell parentage never mattered. The Cmd+P palette is here for the
          same reason — the shortcut works wherever you are. */}
      <FilePalette />
      {/* A desktop update that arrived mid-session; one at boot shows on the splash (main.tsx). */}
      <DesktopUpdateWhatsNew />
      {previewOpen && (
        <ErrorBoundary fallback={<PreviewFailedModal />}>
          <Suspense fallback={null}>
            <MonacoPreviewModal />
          </Suspense>
        </ErrorBoundary>
      )}
      <LoginModal />
      <OpenaiLoginModal />
      <GuardAllowlistReviewModal />
      <McpConnectionsReviewModal />
      <MemoryReviewModal />
    </>
  );
}

/** Stands in for the preview modal, so whatever is open behind it stays mounted. */
function PreviewFailedModal() {
  const closeFilePreview = useStore((s) => s.closeFilePreview);
  return (
    <Modal opened onClose={closeFilePreview} title={FILE_VIEW_FAILED} centered>
      <Stack align="flex-start" gap="sm">
        <Text size="sm" c="dimmed">
          Reload to continue.
        </Text>
        <Button variant="light" size="xs" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </Stack>
    </Modal>
  );
}

function Shell() {
  const { sessionId: urlSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const selectedSessionId = useStore((s) => s.selectedSessionId);
  const selectSession = useStore((s) => s.selectSession);
  // Per-key, not the whole dict: subscribing to `sessions` re-renders the shell
  // (and everything under it) whenever any other session's metadata changes.
  const selectedSession = useStore((s) => (s.selectedSessionId ? s.sessions[s.selectedSessionId] : undefined));
  const projects = useStore((s) => s.projects);
  const activeProject = useStore((s) => s.activeProject);
  const projectKeys = useStore((s) => s.projectKeys);
  const setActiveProject = useStore((s) => s.setActiveProject);
  const sidebarMode = useStore(selectSidebarMode);
  const hasSearchPreview = useStore((s) => s.searchPreview !== null);
  const [workflowEditorOpen, setWorkflowEditorOpen] = useState(false);
  // Which library the modal lands on — the sidebar has an entry point per library.
  const [workflowEditorView, setWorkflowEditorView] = useState<WorkflowEditorView>('workflows');
  const isPhone = useIsPhone();
  // Real drawer state, rather than the desktop rule reused. On a phone the
  // navbar is the only way to reach another session, so "collapsed" has to mean
  // "closed until asked for" and not "there is no workspace".
  const [navOpen, { toggle: toggleNav, close: closeNav }] = useDisclosure(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_STORAGE_KEY));
    // Clamped against the viewport too: a width saved on a 27" display would
    // otherwise open a 560px drawer over a 390px screen.
    return clampSidebar(saved || SIDEBAR_MIN);
  });
  // Desktop: the projects panel hidden, the rail and the tabs kept. Its width is
  // untouched by a collapse, so it comes back at the last dragged width.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true');
  const setCollapsedTo = useCallback((next: boolean) => {
    setCollapsed((c) => {
      if (c === next) return c;
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      return next;
    });
  }, []);
  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(!c));
      return !c;
    });
  }, []);

  // The panel edge's drag (SidebarEdge): where the edge's left side, the panel's
  // right one, should be. The rail and the gutter sit left of the panel, so its
  // width is that less both. Dragged well past the narrowest width it folds
  // away, and dragged back out it unfolds: the same edge serves an open panel
  // and a folded one.
  const dragEdge = useCallback(
    (left: number) => {
      const w = left - (RAIL_WIDTH + PANEL_GUTTER);
      if (w < SIDEBAR_MIN / 2) {
        setCollapsedTo(true);
        return;
      }
      setCollapsedTo(false);
      setSidebarWidth(clampSidebar(w));
    },
    [setCollapsedTo],
  );
  const endEdgeDrag = useCallback(() => {
    setSidebarWidth((w) => {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(w));
      return w;
    });
  }, []);
  const nudgeSidebar = useCallback((delta: number) => {
    setSidebarWidth((w) => {
      const next = clampSidebar(w + delta);
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      return next;
    });
  }, []);

  const hasProjects = projects.length > 0;
  /**
   * A guest has no project list — the host's folders are not theirs to open — so
   * `hasProjects` is false and, on its own, would collapse the sidebar and put a
   * folder picker where the shared session should be. What matters is whether
   * there is anything to *show*, which for a guest is the sessions they hold.
   */
  const guest = useStore((s) => s.access !== null);
  const sessionCount = useStore((s) => Object.keys(s.sessions).length);
  const hasWorkspace = hasProjects || (guest && sessionCount > 0);

  const openWorkflowEditor = (view: WorkflowEditorView) => {
    if (isPhone) closeNav();
    setWorkflowEditorView(view);
    setWorkflowEditorOpen(true);
  };

  // ⌘B / Ctrl+B shows and hides the projects panel. Desktop only — a phone's
  // sidebar is a drawer with its own burger — and only with something to show.
  // Not ignored in text fields: like ⌘F, it has to work from the composer.
  const canToggleSidebar = !isPhone && hasWorkspace;
  useHotkeys(
    [['mod+B', () => canToggleSidebar && toggleCollapsed(), { preventDefault: canToggleSidebar }]],
    [],
    true,
  );
  const panelShown = hasWorkspace && !collapsed;

  // Browser tab habits for the header strip: ⌘⇧[ / ⌘⇧] step left / right with
  // wrap-around, ⌘1–⌘8 jump by position and ⌘9 to the last tab. The brackets
  // match the physical key (shift turns `]` into `}`); ⌘1–9 only in the desktop
  // window, since a browser tab keeps them for its own tabs. Skipped on a phone
  // (no strip) and while an overlay or the file preview owns the keyboard. The
  // default is prevented only when a tab is activated, so an unhandled press
  // still reaches the browser.
  const tabKeyGuard = () =>
    !isPhone && !useStore.getState().filePreview && useStore.getState().sessionTabs.length > 0 && !overlayOpen();
  const stepTab = (delta: 1 | -1) => (e: KeyboardEvent) => {
    if (tabKeyGuard() && useStore.getState().stepSessionTab(delta)) e.preventDefault();
  };
  const jumpTab = (n: number) => (e: KeyboardEvent) => {
    if (tabKeyGuard() && useStore.getState().activateNthSessionTab(n)) e.preventDefault();
  };
  useHotkeys(
    [
      ['mod+shift+BracketLeft', stepTab(-1), { usePhysicalKeys: true }],
      ['mod+shift+BracketRight', stepTab(1), { usePhysicalKeys: true }],
      ...(isDesktop()
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
            (n): [string, (e: KeyboardEvent) => void, { preventDefault: false }] => [
              `mod+${n}`,
              jumpTab(n),
              { preventDefault: false },
            ],
          )
        : []),
    ],
    [],
    true,
  );

  // The selected session is the active tab: selecting one opens it as the
  // strip's preview tab (replacing the last preview; a kept tab stays kept), and
  // a URL, a Back press or an auto-select all land the same way. The tab list
  // itself never goes in the URL.
  const openSessionTab = useStore((s) => s.openSessionTab);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  useEffect(() => {
    if (selectedSessionId) openSessionTab(selectedSessionId, { preview: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId]);
  const firstTabActive = useStore(
    (s) =>
      s.sessionTabs.length > 0 &&
      (s.activeFileTab
        ? s.sessionTabs[0].file === s.activeFileTab
        : s.sessionTabs[0].id === s.selectedSessionId),
  );
  // Desktop: a file tab is active, so the card shows that file.
  const activeFileTab = useStore((s) => (isPhone ? null : s.activeFileTab));
  // A tab whose machine is unreachable: selected, but its session is not here.
  const unreachableTab = useStore((s) =>
    s.bootstrapped && s.selectedSessionId && !s.sessions[s.selectedSessionId]
      ? (s.sessionTabs.find((t) => t.id === s.selectedSessionId) ?? null)
      : null,
  );

  // URL -> store (reload, back/forward, pasted links).
  useEffect(() => {
    const target = urlSessionId ?? null;
    if (target !== useStore.getState().selectedSessionId) selectSession(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSessionId]);

  // store -> URL (session created/auto-selected, deleted, sidebar clicks).
  useEffect(() => {
    if ((urlSessionId ?? null) !== selectedSessionId) {
      navigate(selectedSessionId ? `/session/${selectedSessionId}` : '/');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId]);

  // Viewing a session clears its post-turn "done" (pulsating green) badge.
  // Covers both clicking a done session and one finishing while already open.
  useEffect(() => {
    if (selectedSession?.status === 'done') {
      send({ type: 'ackSession', sessionId: selectedSession.id });
    }
  }, [selectedSession?.id, selectedSession?.status]);

  // Selecting a session (URL, auto-select) activates its project tab. Key-aware,
  // like the sidebar's `sessionsInProject`: a work-tree or extra-root session's
  // cwd is not the tab's path, yet it belongs to that tab.
  useEffect(() => {
    if (!selectedSession?.cwd) return;
    const current = projects.find((p) => p.path === activeProject);
    if (current && inProject(selectedSession, projectKeys, current)) return;
    const owner = projects.find((p) => inProject(selectedSession, projectKeys, p));
    if (owner) setActiveProject(owner.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId, selectedSession?.cwd, projects, projectKeys]);

  const sidebar = (
    <Sidebar
      onEditWorkflows={() => openWorkflowEditor('workflows')}
      onBrowseRecipes={() => openWorkflowEditor('recipes')}
      // Picking a session on a phone has to close the drawer, or the thing just
      // picked is behind it.
      onNavigate={isPhone ? closeNav : undefined}
    />
  );
  const headerBar = isPhone ? HEADER_BAR : TAB_BAR;
  const headerHeight = isPhone ? HEADER_HEIGHT : TAB_BAR_HEIGHT;

  return (
    <AppShell
      // Desktop: the rail and the projects panel run the full height and the
      // tab strip sits over the session only. A phone keeps its header bar.
      layout={isPhone ? 'default' : 'alt'}
      header={{ height: headerHeight }}
      navbar={{
        width: isPhone ? sidebarWidth : RAIL_WIDTH + (panelShown ? PANEL_GUTTER + sidebarWidth : 0),
        breakpoint: 'sm',
        // On a desktop the navbar always holds the rail; the panel beside it is
        // what hides (no workspace, or collapsed). On a phone it is a drawer the
        // burger opens.
        collapsed: { desktop: false, mobile: !hasWorkspace || !navOpen },
      }}
      withBorder={isPhone}
      padding={0}
    >
      <AppShell.Header className={isPhone ? 'lines-safe-top' : 'lines-safe-top lines-shell-header'}>
        {isPhone ? (
          <Box style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
            {hasWorkspace && (
              <Burger
                opened={navOpen}
                onClick={toggleNav}
                size="sm"
                ml="xs"
                hiddenFrom="sm"
                aria-label="Sessions"
              />
            )}
            <Box style={{ flex: 1, minWidth: 0, height: '100%' }}>
              <ProjectTabs />
            </Box>
          </Box>
        ) : (
          <SessionTabs />
        )}
      </AppShell.Header>
      <ConnectionBanner headerHeight={headerBar} />
      <SkewBanner headerHeight={headerBar} />
      <WorkerBanner headerHeight={headerBar} />
      <UpdateBanner headerHeight={headerBar} />
      {isPhone ? (
        <AppShell.Navbar>{sidebar}</AppShell.Navbar>
      ) : (
        <AppShell.Navbar className="lines-shell-navbar">
          <MachineRail />
          {/* Kept mounted while hidden: the new-session hotkey and the tab
              strip's "+" are answered by it. */}
          <Box
            className="lines-shell-panel"
            style={panelShown ? { paddingLeft: PANEL_GUTTER } : { display: 'none' }}
          >
            {sidebar}
          </Box>
          {/* In the gap before the card, open or folded: a click folds and
              unfolds the panel, a drag resizes it. */}
          {hasWorkspace && (
            <SidebarEdge
              collapsed={collapsed}
              width={sidebarWidth}
              max={SIDEBAR_MAX}
              onToggle={toggleCollapsed}
              onDrag={dragEdge}
              onDragEnd={endEdgeDrag}
              onNudge={nudgeSidebar}
            />
          )}
        </AppShell.Navbar>
      )}
      <AppShell.Main className={isPhone ? undefined : 'lines-shell-main'}>
        {/* `--lines-viewport`, not `100vh`: on a phone they differ by the
            browser toolbar and by the keyboard, and the composer lives at the
            bottom of this box. See lib/viewport.ts. */}
        <Box
          h={`calc(var(--lines-viewport) - ${headerHeight})`}
          // Left: the gap between the projects panel and the card, which the
          // tab strip repeats so the first tab still lines up with the card.
          style={isPhone ? undefined : { padding: '0 8px 8px var(--lines-card-gap)' }}
        >
          <Box
            id={isPhone ? undefined : 'lines-session-card'}
            className={isPhone ? undefined : 'lines-shell-card'}
            data-first-tab-active={(!isPhone && firstTabActive) || undefined}
            h="100%"
          >
          {!hasWorkspace ? (
            // A guest cannot open a project on somebody else's machine, so the
            // picker would be a dead end offering an action they do not have.
            guest ? (
              <Center h="100%">
                <Stack align="center" gap="xs" maw={420}>
                  <IconMessageChatbot size={48} stroke={1.2} opacity={0.4} />
                  <Title order={4} c="dimmed">
                    Nothing shared with you yet
                  </Title>
                  <Text size="sm" c="dimmed" ta="center">
                    When someone shares a session on this machine it appears here.
                  </Text>
                </Stack>
              </Center>
            ) : (
              <ProjectPicker />
            )
          ) : activeFileTab ? (
            // A file tab: its own pane, keyed so switching files remounts the editor
            // and clears a failed one.
            <ErrorBoundary key={activeFileTab} title={FILE_VIEW_FAILED}>
              <Suspense
                fallback={
                  <Center h="100%">
                    <Loader />
                  </Center>
                }
              >
                <FileTabPane path={activeFileTab} />
              </Suspense>
            </ErrorBoundary>
          ) : sidebarMode === 'files' && isPhone ? (
            <ErrorBoundary key="files" title={FILE_VIEW_FAILED}>
              <Suspense
                fallback={
                  <Center h="100%">
                    <Loader />
                  </Center>
                }
              >
                <FilesView />
              </Suspense>
            </ErrorBoundary>
          ) : hasSearchPreview ? (
            // A file-search hit: shown here so the sidebar keeps the results.
            <ErrorBoundary key="search" title={FILE_VIEW_FAILED}>
              <Suspense
                fallback={
                  <Center h="100%">
                    <Loader />
                  </Center>
                }
              >
                <SearchPreviewView />
              </Suspense>
            </ErrorBoundary>
          ) : selectedSessionId && selectedSession ? (
            <ErrorBoundary key={selectedSessionId}>
              <SessionView sessionId={selectedSessionId} onEditWorkflows={() => openWorkflowEditor('workflows')} />
            </ErrorBoundary>
          ) : unreachableTab ? (
            // A tab is never closed for being unreachable; it says so instead.
            <Center h="100%">
              <Stack align="center" gap="xs" maw={420}>
                <IconCloudOff size={44} stroke={1.2} opacity={0.4} />
                <Title order={4} c="dimmed">
                  {unreachableTab.name ?? 'This session'} isn’t reachable
                </Title>
                <Text size="sm" c="dimmed" ta="center">
                  Its machine is offline or not linked right now. The tab stays open and picks up
                  where it left off once the machine is back.
                </Text>
                <Button variant="default" mt="xs" onClick={() => closeSessionTab(unreachableTab.id)}>
                  Close tab
                </Button>
              </Stack>
            </Center>
          ) : (
            <Center h="100%">
              <Stack align="center" gap="xs">
                <IconMessageChatbot size={48} stroke={1.2} opacity={0.4} />
                <Title order={4} c="dimmed">
                  No session selected
                </Title>
                <Text size="sm" c="dimmed">
                  {guest
                    ? 'Pick a shared session from the sidebar.'
                    : `Start one with New session — it runs right away in ${
                        activeProject?.split('/').filter(Boolean).pop() ?? 'the active project'
                      }.`}
                </Text>
              </Stack>
            </Center>
          )}
          </Box>
        </Box>
      </AppShell.Main>
      {/* Design panes outlive the session view, so switching sessions never interrupts them. */}
      <KubiHosts />
      <WorkflowEditor
        opened={workflowEditorOpen}
        initialView={workflowEditorView}
        onClose={() => setWorkflowEditorOpen(false)}
      />
    </AppShell>
  );
}
