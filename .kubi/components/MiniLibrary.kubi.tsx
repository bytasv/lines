import { useState, type ComponentType } from 'react';
import { MiniLibrary } from '../../web/src/components/assets/MiniLibrary';
import { withSessionStore } from '../decorators';
import { GEN_ASSETS } from '../gen';

// The library small, as resting on the rail's Assets button opens it: the places on the left, what is
// in the chosen one on the right. With something dragged over it the same rows are the places to let
// it go on, and a place is held open for it. The button itself is in MachineRail.

interface Args {
  /** all, starred, uploads, a folder's id (hero, ads, q1, onb), or `new` while something is dragged. */
  at?: string;
  /** Words in the search field. */
  query?: string;
  /** An asset's id: it is being dragged, and would go to `at`. */
  drag?: string;
  scheme?: 'light';
}

function MiniLibraryStory({ at = 'starred', query, drag }: Args) {
  const [place, setPlace] = useState(query ? 'all' : at);
  const [held] = useState(() => GEN_ASSETS.filter((a) => a.id === drag));
  return (
    // The popover it is in, which places it beside the button in the app.
    <div className="lines-mini" style={{ position: 'relative', width: 576 }}>
      <MiniLibrary at={place} onAt={setPlace} query={query} drag={held.length ? held : null} />
    </div>
  );
}

const withRoom = (Story: ComponentType) => (
  <div style={{ width: 'max-content', padding: 24 }}>
    <Story />
  </div>
);

export default {
  component: MiniLibrary,
  render: (args: Args) => <MiniLibraryStory key={`${args.at} ${args.query} ${args.drag}`} {...args} />,
  title: 'Gen AI/MiniLibrary',
  argTypes: {
    at: { control: 'select', options: ['all', 'starred', 'uploads', 'hero', 'ads', 'q1', 'onb', 'new'] },
    query: { type: 'string' },
    drag: { control: 'select', options: [undefined, ...GEN_ASSETS.map((a) => a.id)] },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { at: 'starred' },
  decorators: [withSessionStore, withRoom],
};

export const Starred = {};
export const FolderWithFolders = { args: { at: 'ads' } };
export const Search = { args: { query: 'desk' } };
export const Dragging = { args: { at: 'starred', drag: 'ridge' } };
export const DraggingToFolder = { args: { at: 'q1', drag: 'ridge' } };
