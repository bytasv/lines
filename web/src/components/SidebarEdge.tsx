import { MOD } from '../lib/platform';
import { PanelEdge } from './PanelEdge';

/**
 * The projects panel's edge, in the gap between the panel (or, folded, the
 * rail) and the session card, the window's full height. A click folds the panel
 * away or brings it back, a drag resizes it, and dragging far enough left folds
 * it: the shared panel edge (PanelEdge), the same control as the one between the
 * conversation and the Design pane. Its line shows only while the pointer is on
 * it, since the gap already separates the panel from the card.
 */
export function SidebarEdge({
  collapsed,
  width,
  max,
  onToggle,
  onDrag,
  onDragEnd,
  onNudge,
}: {
  collapsed: boolean;
  /** The panel's width, for assistive tech. */
  width: number;
  max: number;
  onToggle: () => void;
  /** Where the edge's left side should be (viewport x) while a drag is under way. */
  onDrag: (left: number) => void;
  onDragEnd: () => void;
  onNudge: (delta: number) => void;
}) {
  return (
    <PanelEdge
      className="lines-sidebar-edge"
      collapsed={collapsed}
      width={width}
      max={max}
      labels={{
        open: `Projects panel edge: click to collapse (${MOD}B), drag to resize`,
        collapsed: `Show projects (${MOD}B)`,
      }}
      onToggle={onToggle}
      onDrag={onDrag}
      onDragEnd={onDragEnd}
      onNudge={onNudge}
    />
  );
}
