import { MOD } from '../lib/platform';
import { PanelEdge } from './PanelEdge';

/**
 * The open projects panel's edge, in the gap between the panel and the session
 * card, the window's full height. A click hides the panel, a drag resizes it,
 * and letting go far enough left hides it: the shared panel edge (PanelEdge),
 * the same control as the one between the conversation and the Design pane. Its
 * line shows only while the pointer is on it, since the gap already separates
 * the panel from the card.
 */
export function SidebarEdge({
  width,
  min,
  max,
  onResize,
  onResizeEnd,
  onHide,
}: {
  /** The panel's width. */
  width: number;
  min: number;
  max: number;
  /** The width asked for, not clamped. */
  onResize: (width: number) => void;
  onResizeEnd: () => void;
  onHide: () => void;
}) {
  return (
    <PanelEdge
      className="lines-sidebar-edge"
      width={width}
      min={min}
      max={max}
      label={`Projects panel edge: click to hide (${MOD}B), drag to resize`}
      onResize={onResize}
      onResizeEnd={onResizeEnd}
      onHide={onHide}
    />
  );
}
