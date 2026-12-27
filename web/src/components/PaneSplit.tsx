import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Stack } from '@mantine/core';
import { MOD } from '../lib/platform';
import { useStore } from '../store';
import { askStyles } from './AskCard';
import cs from './Composer.module.css';
import { PanelEdge } from './PanelEdge';
import classes from './PaneSplit.module.css';

const CONVERSATION_DEFAULT_PX = 372;
const CONVERSATION_MIN_PX = 300;
const PANE_MIN_PX = 360;

/**
 * The edge between the conversation and the pane: the shared panel edge
 * (PanelEdge), the same control as the projects panel's. A click hides the
 * conversation, a drag resizes it, and letting go far enough left hides it.
 */
function DesignEdge({
  width,
  onWidth,
  onHide,
  containerRef,
}: {
  width: number;
  onWidth: (px: number) => void;
  onHide: () => void;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  /** The widest the conversation may be: the pane keeps its minimum. Unknown before the body is laid out. */
  const maxWidth = () => {
    const body = containerRef.current;
    return body ? Math.max(CONVERSATION_MIN_PX, body.clientWidth - PANE_MIN_PX) : null;
  };
  const clamp = (w: number) =>
    Math.round(Math.min(Math.max(w, CONVERSATION_MIN_PX), maxWidth() ?? Number.POSITIVE_INFINITY));
  return (
    <PanelEdge
      className={classes.edge}
      width={width}
      min={CONVERSATION_MIN_PX}
      // For assistive tech only, so read as the body stands at this render.
      max={maxWidth() ?? width}
      label={`Conversation edge: click to hide the chat (${MOD}\\ hides both side panels), drag to resize`}
      testId="design-edge"
      onResize={(w) => onWidth(clamp(w))}
      onHide={onHide}
    />
  );
}

/**
 * A session's card: its chat, and beside it the pane when one is open, the plan or the
 * design. The chat has one place in the tree either way, so opening, closing and
 * switching the pane never remounts it: it keeps its scroll, its draft and a dictation.
 */
export function PaneSplit({
  sessionId,
  title,
  conversation,
  pane,
}: {
  sessionId: string;
  /** The chat's title row. Goes with the chat when that is hidden. */
  title: ReactNode;
  conversation: ReactNode;
  /** A PaneColumn, or null while nothing is open. */
  pane: ReactNode | null;
}) {
  const open = !!pane;
  const [width, setWidth] = useState(CONVERSATION_DEFAULT_PX);
  // Per session, and it outlives a switch away and back; closing the pane forgets it.
  const hidden = useStore((s) => !!s.chatHidden[sessionId]);
  const setChatHidden = useStore((s) => s.setChatHidden);
  const chatShown = !open || !hidden;
  // On screen from here until it closes: what ⌘\ hides, and whose alerts count as unseen.
  useLayoutEffect(() => {
    if (!open) return;
    const { setDesignSession } = useStore.getState();
    setDesignSession(sessionId);
    return () => {
      if (useStore.getState().designSession === sessionId) setDesignSession(null);
    };
  }, [sessionId, open]);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={bodyRef} className={classes.split}>
      {chatShown && (
        // Stable hooks (session-view, transcript, composer, question-card) for the
        // Design pane's capture of the real UI: a selector to capture, and the layer
        // names Kubi gives the parts.
        <Stack
          key="chat"
          gap={0}
          h="100%"
          data-testid="session-view"
          style={open ? { width, flexShrink: 0, minWidth: 0 } : { flex: 1, minWidth: 0 }}
        >
          {title}
          {conversation}
        </Stack>
      )}
      {open && chatShown && (
        <DesignEdge
          key="edge"
          width={width}
          onWidth={setWidth}
          onHide={() => setChatHidden(sessionId, true)}
          containerRef={bodyRef}
        />
      )}
      {pane}
    </div>
  );
}

/** The pane itself: its switches and controls in a row, over the sheet with its content and its footer. */
export function PaneColumn({
  sessionId,
  controls,
  footer,
  children,
}: {
  sessionId: string;
  controls: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const besideChat = !useStore((s) => s.chatHidden[sessionId]);
  return (
    <div className={classes.column} data-beside-chat={besideChat || undefined}>
      <div className={classes.controls}>{controls}</div>
      {/* Mounted through every toggle of the chat: a new Kubi slot would re-attach the editor. */}
      <div className={classes.sheet}>
        {children}
        {footer}
      </div>
    </div>
  );
}

/** The Plan and Design switches, side by side: they end the chat's title row, or head the open pane's. */
export function PaneToggles({ children }: { children: ReactNode }) {
  return <span className={classes.toggles}>{children}</span>;
}

/** What the pane asks for, as a line under it. */
export function PaneFooter({ says, phone, children }: { says: ReactNode; phone?: boolean; children?: ReactNode }) {
  return (
    <div className={`${cs.palette} ${classes.footer}`} data-phone={phone || undefined} data-testid="pane-footer">
      <span className={classes.says}>{says}</span>
      {children && <span className={askStyles.actions}>{children}</span>}
    </div>
  );
}
