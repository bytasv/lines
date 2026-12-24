import { useId } from 'react';
import { KubiHeaderControls } from '../../web/src/components/KubiPane';
import { withSessionStore } from '../decorators';
import { useFixtureDesign } from '../designPane';

// The Design pane's half of the session header: document and page, Design or
// Preview, Kubi's panels, save state, the no-file-changes check, live components,
// Sync to code. It fills the width it is given.

function Header() {
  const design = useFixtureDesign(`kubi-header-${useId()}`);
  return <KubiHeaderControls design={design} />;
}

export default {
  component: KubiHeaderControls,
  render: () => <Header />,
  title: 'Design/KubiHeaderControls',
  decorators: [withSessionStore],
};

export const Saved = {};
