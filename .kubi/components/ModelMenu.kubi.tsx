import { useEffect, useRef, useState } from 'react';
import { ModelMenu } from '../../web/src/components/ModelMenu';
import composer from '../../web/src/components/Composer.module.css';
import { modelSelectData } from '../../web/src/lib/modelSelect';
import { useStore } from '../../web/src/store';
import { withSessionStore } from '../decorators';

// Which model works: the composer's picker, and each step's in the settings of a run.

interface Args {
  value: string;
  disabled?: boolean;
  /** Rows for a finger, as on a phone. */
  touch?: boolean;
  /** OpenAI's rows cannot be picked, and say why. */
  openaiMissing?: boolean;
  /** Open on mount. */
  open?: boolean;
}

/** On the composer's palette, which its colours come from, and with no ground of its own: it sits on cards. */
function Interactive({ value, disabled, touch, openaiMissing, open }: Args) {
  const root = useRef<HTMLDivElement>(null);
  const models = useStore((s) => s.models);
  const [picked, setPicked] = useState(value);
  useEffect(() => setPicked(value), [value]);
  useEffect(() => {
    if (open) root.current?.querySelector('button')?.click();
  }, [open]);
  return (
    <div ref={root} className={`${composer.palette} kubi-model`} style={{ width: 'max-content' }}>
      <style>{'.kubi-mantine-root:has(> .kubi-model) { background: transparent !important; }'}</style>
      <ModelMenu
        options={modelSelectData(
          models,
          picked,
          openaiMissing ? { unavailable: { openai: 'Connect an OpenAI account in Settings' } } : {},
        )}
        value={picked}
        text={models.find((m) => m.id === picked)?.label ?? picked}
        onChange={setPicked}
        disabled={disabled}
        touch={touch}
      />
    </div>
  );
}

export default {
  component: ModelMenu,
  render: (args: Args) => <Interactive {...args} />,
  title: 'Controls/ModelMenu',
  argTypes: {
    value: { type: 'string' },
    disabled: { type: 'boolean' },
    touch: { type: 'boolean' },
    openaiMissing: { type: 'boolean' },
    open: { type: 'boolean' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { value: 'claude-opus-5-5' },
  decorators: [withSessionStore],
};

export const Closed = {};
export const Open = { args: { open: true } };
export const OpenTouch = { args: { open: true, touch: true } };
export const OpenAIMissing = { args: { open: true, openaiMissing: true } };
export const Disabled = { args: { disabled: true } };
