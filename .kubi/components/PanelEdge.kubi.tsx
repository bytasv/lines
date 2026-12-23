import { useState } from 'react';
import { PanelEdge } from '../../web/src/components/PanelEdge';

// An open panel's edge: the projects panel's, in the gap before the session card
// (SidebarEdge), and the chat's, beside the Design pane. A line and a pill on
// hover. A hidden panel has no edge; it waits in the rail's tab (RailTab).

interface Args {
  divider?: boolean;
  /** The edge runs the height of what it sits beside. */
  edgeHeight?: number;
}

function Edge({ divider, edgeHeight = 240 }: Args) {
  const [width, setWidth] = useState(280);
  return (
    <div style={{ position: 'relative', width: 'var(--lines-card-gap)', height: edgeHeight, background: 'var(--lines-chrome)' }}>
      <PanelEdge
        divider={divider}
        width={width}
        min={280}
        max={560}
        label="Projects panel edge: click to hide, drag to resize"
        style={{ position: 'absolute', inset: 0 }}
        onResize={(w) => setWidth(Math.min(560, Math.max(280, w)))}
        onHide={() => {}}
      />
    </div>
  );
}

export default {
  component: PanelEdge,
  render: (args: Args) => <Edge {...args} />,
  title: 'Shell/PanelEdge',
  argTypes: {
    divider: { type: 'boolean' },
    edgeHeight: { type: 'number' },
  },
};

export const Open = {};
export const OpenDivider = { args: { divider: true } };
