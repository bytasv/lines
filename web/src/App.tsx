import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { AppShell, Box, Button, Center, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { IconCloudOff, IconMessageChatbot } from '@tabler/icons-react';
import { linesOnScreen, sessionOnScreen, stripUnits, useStore, visibleTabId } from './store';
import { inProject } from './lib/machines';
import { Sidebar } from './components/Sidebar';
import { SessionView } from './components/SessionView';
import { DesignViewer } from './components/DesignPreview';
import { KubiHosts } from './components/KubiPane';
import { MachineConnecting } from './components/MachineConnecting';
import { MachineList } from './components/MachineList';
import { MachineRail } from './components/MachineRail';
import { PhoneInbox, PhoneInboxButton } from './components/PhoneInbox';
import { PHONE_SHELL, PhoneLayer, PhoneShellParts, SessionLayer } from './components/PhoneLayer';
import { SessionBar } from './components/SessionBar';
import { SessionTabs } from './components/SessionTabs';
import { RailTab } from './components/RailTab';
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
import { AssetLightbox } from './components/assets/AssetLightbox';
import { LibraryPane } from './components/assets/LibraryPane';
import { PhoneAssets } from './components/assets/PhoneAssets';
import { PhoneAssetViewer } from './components/assets/PhoneAssetViewer';
import { LibraryNote } from './components/assets/LibraryNote';
import { ManageTags } from './components/assets/ManageTags';
import { openLibraryTab } from './components/assets/shared';
import { TagDialog } from './components/assets/Tags';
import { useLibraryTabs } from './components/assets/useLibraryTabs';
import { GEN_WITHOUT_MACHINE, useAssetsEnabled, useGenSync } from './lib/gen';
import { mayHandOver, noteHandedOver, pendingAsked } from './lib/asked';
import { useIsPhone } from './lib/layout';
import { linesOn } from './lib/lines';
import { dialogOpen, isDesktop, overlayOpen } from './lib/platform';
import { usePageFocused } from './lib/pageFocus';
import { isIos } from './lib/push';
import { useSplashState } from './lib/splash';
import { send } from './ws';
import phone from './components/Phone.module.css';

/**
 * The two editor surfaces reachable from here, split out of the entry chunk.
 *
 * Monaco is several megabytes, and a static import anywhere in this graph puts
 * all of it in front of the first paint — for every screen, including the ones
 * with no editor on them. Lazy, they are fetched when a file or a diff is
 * actually opened. Each of these modules imports `lib/monacoSetup` itself, so
 * the CDN override still runs before the editor mounts.
 */
const FileTabPane = lazy(() => import('./components/FilesView').then((m) => ({ default: m.FileTabPane })));
const MonacoPreviewModal = lazy(() =>
  import('./components/MonacoPreviewModal').then((m) => ({ default: m.MonacoPreviewModal })),
);
/** Shown when one of the above cannot be fetched or fails to render. */
const FILE_VIEW_FAILED = 'This file view failed to load';

/**
 * The desktop shell's header is the session tab strip. The tabs sit at its
 * bottom, opening into the card; the rest is air above them. The box it sits in
 * also reaches up under a status bar, where there is one.
 */
const TAB_BAR = 54;
const TAB_BAR_HEIGHT = `calc(${TAB_BAR}px + var(--lines-safe-top))`;
/** The bar over each of a phone's layers (Phone.module.css). */
const PHONE_BAR = 48;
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

function clampSidebar(w: number) {
  // The viewport is the real upper bound. `window.innerWidth` is read per call
  // rather than captured: a phone rotates, and a desktop window is resized.
  const max = Math.min(SIDEBAR_MAX, Math.max(240, window.innerWidth - 48));
  return Math.min(max, Math.max(Math.min(SIDEBAR_MIN, max), w));
}

export function App() {
  // A local window reads the library through its bridge, once that is there and knows how.
  useGenSync(useStore((s) => GEN_WITHOUT_MACHINE || (s.connectionStatus === 'connected' && s.bridge?.genAi === true)));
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
      <DesignViewer />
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
  const setPhoneView = useStore((s) => s.setPhoneView);
  const setInboxOpen = useStore((s) => s.setInboxOpen);
  const [workflowEditorOpen, setWorkflowEditorOpen] = useState(false);
  // Which library the modal lands on — the sidebar has an entry point per library.
  const [workflowEditorView, setWorkflowEditorView] = useState<WorkflowEditorView>('workflows');
  const isPhone = useIsPhone();
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_STORAGE_KEY));
    // Clamped against the viewport too: a width saved on a 27" display would
    // otherwise leave a small window no room for the session.
    return clampSidebar(saved || SIDEBAR_MIN);
  });
  // Desktop: the projects panel hidden, the rail and the tabs kept. Its width is
  // untouched by hiding, so it comes back at the last dragged width.
  const projectsHidden = useStore((s) => s.projectsHidden);
  const setProjectsHidden = useStore((s) => s.setProjectsHidden);
  const toggleSidePanels = useStore((s) => s.toggleSidePanels);
  // A design covers the display (KubiPane): the shell is laid out as ever, but not seen (index.css).
  const previewing = useStore((s) => s.previewSession !== null);

  const resizeSidebar = useCallback((w: number) => setSidebarWidth(clampSidebar(w)), []);
  const keepSidebarWidth = useCallback(() => {
    setSidebarWidth((w) => {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(w));
      return w;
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
    setWorkflowEditorView(view);
    setWorkflowEditorOpen(true);
  };

  // The asset library belongs to no project: its panel and its tabs are there without one.
  const assetsEnabled = useAssetsEnabled();
  const assetsOpen = useStore((s) => s.assetsOpen) && assetsEnabled;
  const activeAssetTab = useStore((s) => (isPhone ? null : s.activeAssetTab));
  useLibraryTabs();

  // ⌘B / Ctrl+B shows and hides the projects panel, ⌘\ / Ctrl+\ that and the chat
  // beside an open Design pane together. Desktop only — on a phone it
  // is a layer of its own — and only with something to show.
  // Not ignored in text fields: like ⌘F, it has to work from the composer.
  // Nothing under a full-screen Preview, where the change would go unseen.
  const canToggleSidebar = !isPhone && (hasWorkspace || assetsOpen);
  useHotkeys(
    [
      ['mod+B', () => canToggleSidebar && !previewing && setProjectsHidden(!projectsHidden), { preventDefault: canToggleSidebar }],
      [
        'mod+Backslash',
        () => canToggleSidebar && !previewing && toggleSidePanels(),
        { preventDefault: canToggleSidebar, usePhysicalKeys: true },
      ],
    ],
    [],
    true,
  );
  const panelShown = (hasWorkspace || assetsOpen) && !projectsHidden;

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
    // Not from under a folder's or an asset's tab, which may have taken the preview's place:
    // once the session shows again, it has its tab again.
    if (selectedSessionId && !activeAssetTab) openSessionTab(selectedSessionId, { preview: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId, activeAssetTab]);
  // A group stands on the card's edge all along, so the corner is square under a first one too.
  const firstTabActive = useStore((s) => {
    const first = stripUnits(s)[0];
    return !!first && (first.kind === 'group' || first.id === visibleTabId(s));
  });
  // Desktop: a file tab is active, so the card shows that file.
  const activeFileTab = useStore((s) => (isPhone ? null : s.activeFileTab));
  // A tab whose machine is unreachable: selected, but its session is not here.
  const unreachableTab = useStore((s) =>
    s.bootstrapped && s.selectedSessionId && !s.sessions[s.selectedSessionId]
      ? (s.sessionTabs.find((t) => t.id === s.selectedSessionId) ?? null)
      : null,
  );

  // A phone starts on the session there is, else on the list. Before the first
  // paint, and once: turning it, or going to the docs and back, changes nothing.
  useLayoutEffect(() => {
    const { phoneView, selectedSessionId: selected } = useStore.getState();
    if (isPhone && !phoneView) setPhoneView(urlSessionId || selected ? 'session' : 'sessions');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone]);

  // URL -> store (reload, back/forward, pasted links).
  useEffect(() => {
    const target = urlSessionId ?? null;
    if (target === useStore.getState().selectedSessionId) return;
    selectSession(target);
    // On a phone it may be under the list, or the inbox: what the URL names comes forward.
    if (target && useStore.getState().phoneView) {
      setPhoneView('session');
      setInboxOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSessionId]);

  // store -> URL (session created/auto-selected, deleted, sidebar clicks). On an
  // iPhone no history entry: Safari's edge swipe would walk back through every
  // session opened, on the same finger as the shell's own way back.
  useEffect(() => {
    if ((urlSessionId ?? null) !== selectedSessionId) {
      navigate(selectedSessionId ? `/session/${selectedSessionId}` : '/', { replace: isIos() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId]);

  // A phone's session went away while it was in front (deleted, or closed): the
  // list is what is left.
  useEffect(() => {
    const { phoneView, selectedSessionId: selected } = useStore.getState();
    if (isPhone && phoneView === 'session' && !selected) setPhoneView('sessions');
  }, [isPhone, selectedSessionId, setPhoneView]);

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

  // A guest cannot open a project on somebody else's machine, so the picker would
  // be a dead end offering an action they do not have.
  const noWorkspace = guest ? (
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
  );
  const sidebar = (
    <Sidebar
      onEditWorkflows={() => openWorkflowEditor('workflows')}
      onBrowseRecipes={() => openWorkflowEditor('recipes')}
      empty={isPhone && !hasWorkspace ? noWorkspace : undefined}
    />
  );
  const barHeight = isPhone ? PHONE_BAR : TAB_BAR;

  return (
    <AppShell
      className={isPhone ? PHONE_SHELL : undefined}
      // Desktop: the rail and the projects panel run the full height and the tab
      // strip sits over the session only. A phone has neither: its three layers
      // fill the shell, and Main is the one on top.
      layout="alt"
      header={isPhone ? undefined : { height: TAB_BAR_HEIGHT }}
      navbar={
        isPhone
          ? undefined
          : {
              width: RAIL_WIDTH + (panelShown ? PANEL_GUTTER + sidebarWidth : 0),
              breakpoint: 'sm',
              // It always holds the rail; the panel beside it is what hides (no
              // workspace, or hidden).
              collapsed: { desktop: false, mobile: false },
            }
      }
      withBorder={false}
      padding={0}
      data-previewing={previewing || undefined}
    >
      {!isPhone && (
        <AppShell.Header className="lines-safe-top lines-shell-header">
          <SessionTabs />
        </AppShell.Header>
      )}
      <ConnectionBanner headerHeight={barHeight} />
      <SkewBanner headerHeight={barHeight} />
      <WorkerBanner headerHeight={barHeight} />
      <UpdateBanner headerHeight={barHeight} />
      {isPhone ? (
        <>
          <PhoneLayer level={0} label="Machines">
            <MachineList />
          </PhoneLayer>
          <PhoneLayer level={1} label="Sessions">
            {/* What it holds is picked on the layer under it. The sessions stay mounted for what they answer. */}
            {assetsOpen && <PhoneAssets />}
            <div style={{ display: assetsOpen ? 'none' : 'contents' }}>
              <MachineConnecting>{sidebar}</MachineConnecting>
            </div>
          </PhoneLayer>
          <PhoneInbox />
        </>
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
          {/* In the gap before the card: a click hides the panel, a drag resizes it. */}
          {panelShown && (
            <SidebarEdge
              width={sidebarWidth}
              min={SIDEBAR_MIN}
              max={SIDEBAR_MAX}
              onResize={resizeSidebar}
              onResizeEnd={keepSidebarWidth}
              onHide={() => setProjectsHidden(true)}
            />
          )}
          {/* What is closed waits at the rail's foot. */}
          {(hasWorkspace || assetsOpen) && <RailTab projects={projectsHidden} />}
        </AppShell.Navbar>
      )}
      <SessionLayer phone={isPhone} className="lines-shell-main">
        {isPhone && <SessionBar />}
        {/* `--lines-viewport`, not `100vh`: on a phone they differ by the
            browser toolbar and by the keyboard, and the composer lives at the
            bottom of this box. See lib/viewport.ts. */}
        <Box
          className={isPhone ? phone.slot : undefined}
          h={isPhone ? undefined : `calc(var(--lines-viewport) - ${TAB_BAR_HEIGHT})`}
          // Left: the gap between the projects panel and the card, which the
          // tab strip repeats so the first tab still lines up with the card.
          style={isPhone ? undefined : { padding: '0 8px 8px var(--lines-card-gap)' }}
        >
          <Box
            className={isPhone ? phone.card : 'lines-shell-card'}
            data-first-tab-active={(!isPhone && firstTabActive) || undefined}
            // The rail's tab reaches over the card's corner: what sits there keeps clear of it (index.css).
            data-rail-tab={(!isPhone && hasWorkspace && projectsHidden) || undefined}
            h="100%"
          >
            {activeAssetTab && assetsEnabled ? (
              <ErrorBoundary key={activeAssetTab.startsWith('asset:') ? 'asset' : activeAssetTab} title="This tab failed to load">
                <LibraryPane tabId={activeAssetTab} />
              </ErrorBoundary>
            ) : !hasWorkspace && !isPhone ? (
              noWorkspace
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
            ) : selectedSessionId && selectedSession ? (
              <ErrorBoundary key={selectedSessionId}>
                <SessionView sessionId={selectedSessionId} onEditWorkflows={() => openWorkflowEditor('workflows')} />
                {assetsEnabled && !isPhone && <AssetLightbox />}
              </ErrorBoundary>
            ) : unreachableTab ? (
              // A tab is never closed for being unreachable; it says so instead.
              <Center h="100%">
                <Stack align="center" gap="xs" maw={420} px="md">
                  <IconCloudOff size={44} stroke={1.2} opacity={0.4} />
                  <Title order={4} c="dimmed" ta="center">
                    {unreachableTab.name ?? 'This session'} isn’t reachable
                  </Title>
                  <Text size="sm" c="dimmed" ta="center">
                    Its machine is offline or not linked right now. {isPhone ? 'It' : 'The tab'} stays open and picks
                    up where it left off once the machine is back.
                  </Text>
                  <Button
                    variant="default"
                    mt="xs"
                    onClick={() => closeSessionTab(unreachableTab.id, { alone: isPhone })}
                  >
                    {isPhone ? 'Close session' : 'Close tab'}
                  </Button>
                </Stack>
              </Center>
            ) : isPhone ? // Off the screen, or the edge of one a move elsewhere let go of.
            null : (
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
      </SessionLayer>
      {isPhone && (
        <>
          <PhoneInboxButton />
          <PhoneShellParts />
          {assetsEnabled && <PhoneAssetViewer />}
        </>
      )}
      {assetsEnabled && <TagDialog />}
      {assetsEnabled && !isPhone && (
        <>
          <ManageTags onOpen={openLibraryTab} />
          <LibraryNote />
        </>
      )}
      <AckSession on={sessionOnScreen} />
      <AckSession on={linesOnScreen} />
      <AskedHandover />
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

/**
 * Viewing a session marks it seen: its post-turn "done" (pulsating green) badge goes, and
 * a parked step is no longer news. Whether it was opened so, or got there while open, and
 * only for as long as somebody is looking (`sessionOnScreen`): finished behind another
 * window it waits, for this one's inbox and the user's other devices. A component of its
 * own, so that a layer moving does not render the shell.
 */
function AckSession({ on }: { on: typeof sessionOnScreen | typeof linesOnScreen }) {
  // Asked again when a phone is turned, and when the window gets the focus back.
  useIsPhone();
  usePageFocused();
  const seen = useStore((s) => {
    const id = on(s);
    const session = id ? s.sessions[id] : undefined;
    const parked = session?.status === 'waiting-approval' && !!session.workflow && !session.workflow.parkSeen;
    return parked || session?.status === 'done' ? id : null;
  });
  // Sent again after a dropped link, which may have taken it along.
  const linked = useStore(
    (s) => !!seen && s.machines[s.sessionMachine[seen] ?? s.primaryDeviceId ?? '']?.connectionStatus === 'connected',
  );
  useEffect(() => {
    if (seen && linked) send({ type: 'ackSession', sessionId: seen });
  }, [seen, linked]);
  return null;
}

/** How often a dialog in the way is looked for again: most of them are no part of the store. */
const DIALOG_POLL_MS = 300;

/**
 * Puts what was asked on the landing page into Lines' field, once, and opens the panel on it.
 * Never sent from here, and not before nothing is over the app: lib/asked.ts has the rules,
 * and why they are rules.
 */
function AskedHandover() {
  const [asked, setAsked] = useState(() => pendingAsked() !== null);
  // Until then "What's new" may be up in it, over an app that is mounted already.
  const splash = useSplashState() !== 'hidden';
  const lines = useStore((s) => {
    if (!asked) return null;
    const own = linesOn(s.sessions, s.sessionMachine, s.primaryDeviceId ?? '');
    const clear = mayHandOver({
      splash,
      dialog: false,
      preview: s.previewSession !== null,
      project: s.activeProject !== null,
      lines: own !== null,
      card: own?.status === 'waiting-permission',
    });
    return clear ? own!.id : null;
  });
  useEffect(() => {
    if (!lines) return;
    const handOver = () => {
      const words = pendingAsked();
      if (words && dialogOpen()) return;
      clearInterval(timer);
      setAsked(false);
      if (!words) return;
      noteHandedOver(words);
      const { restorePrompt, showSession } = useStore.getState();
      restorePrompt({ type: 'prompt', sessionId: lines, text: words });
      showSession(lines);
    };
    const timer = setInterval(handOver, DIALOG_POLL_MS);
    handOver();
    return () => clearInterval(timer);
  }, [lines]);
  return null;
}
