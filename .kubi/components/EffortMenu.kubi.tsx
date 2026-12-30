import { useEffect, useRef, useState } from 'react';
import { EffortMenu } from '../../web/src/components/EffortMenu';
import composer from '../../web/src/components/Composer.module.css';
import { effortSelectData, STEP_EFFORTS } from '../../web/src/lib/modelSelect';

// How hard a model works: the composer's picker, a five-bar meter beside the level's name.

interface Args {
  value: string;
  disabled?: boolean;
  /** Open on mount. */
  open?: boolean;
}

/** On the composer's palette, which its colours come from, and with no ground of its own: it sits on cards. */
function Interactive({ value, disabled, open }: Args) {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(value);
  useEffect(() => setPicked(value), [value]);
  useEffect(() => {
    if (open) root.current?.querySelector('button')?.click();
  }, [open]);
  return (
    <div ref={root} className={`${composer.palette} kubi-effort`} style={{ width: 'max-content' }}>
      <style>{'.kubi-mantine-root:has(> .kubi-effort) { background: transparent !important; }'}</style>
      <EffortMenu
        label="Reasoning effort"
        options={effortSelectData(STEP_EFFORTS, picked)}
        value={picked}
        onChange={setPicked}
        disabled={disabled}
        tooltip="How hard the model thinks."
      />
    </div>
  );
}

export default {
  component: EffortMenu,
  render: (args: Args) => <Interactive {...args} />,
  title: 'Controls/EffortMenu',
  argTypes: {
    value: { control: 'select', options: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] },
    disabled: { type: 'boolean' },
    open: { type: 'boolean' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { value: 'auto' },
};

export const Auto = {};
export const High = { args: { value: 'high' } };
export const Max = { args: { value: 'max' } };
export const Open = { args: { value: 'max', open: true } };
export const Disabled = { args: { value: 'high', disabled: true } };
