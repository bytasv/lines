import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Switch, UnstyledButton } from '@mantine/core';
import { IconRotate } from '@tabler/icons-react';
import type { GoalOnMet, WorkflowStepOverride } from '@lines/shared';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import { SessionView } from '../../../web/src/components/SessionView';
import { useStore as appStore } from '../../../web/src/store';
import { askStore } from '../../asks';
import { PhoneLayout } from '../../mocks/layout';
import { StoreOverrides } from '../../mocks/store';
import { createEngine, sessionOf, TRY_SESSION_ID, type RunName } from './engine';
import './stage.css';

/*
 * The workflow header to try out (design only): the app's own session view, with its
 * stepper, transcript, composer and dialogs, reading a session that ./engine plays.
 */

type Size = 'full' | 'narrow' | 'phone';
const WIDTH: Record<Size, number> = { full: 1000, narrow: 560, phone: 390 };

export interface TryItProps {
  run?: RunName;
  size?: Size;
  height?: number;
}

export function TryIt({ run = 'six', size: firstSize = 'full', height = 720 }: TryItProps) {
  const [engine] = useState(() => createEngine(run));
  const state = useSyncExternalStore(engine.subscribe, engine.get);
  useEffect(() => {
    engine.reset();
    return engine.dispose;
  }, [engine]);
  const [size, setSize] = useState<Size>(firstSize);

  // What the composer's own pickers write (model, effort, mode) goes to the real store: lay it over.
  const stored = useSyncExternalStore(appStore.subscribe, () => appStore.getState().sessions[TRY_SESSION_ID]);
  const store = useMemo(() => {
    const session = { ...sessionOf(state), ...(stored ? { model: stored.model, reasoningEffort: stored.reasoningEffort } : {}) };
    return askStore(session, state.events);
  }, [state, stored]);

  // The other side of the real composer and dialogs (mocks/ws).
  useEffect(() => {
    const hear = (e: Event) => {
      const msg = (e as CustomEvent).detail as {
        type: string;
        sessionId?: string;
        text?: string;
        condition?: string;
        maxTurns?: number;
        onMet?: GoalOnMet;
        stepOverrides?: (WorkflowStepOverride | null)[];
      };
      if (msg.sessionId !== TRY_SESSION_ID) return;
      if (msg.type === 'prompt' && msg.text) engine.reply(msg.text);
      if (msg.type === 'interrupt') engine.stop();
      if (msg.type === 'retryTurn') engine.retry();
      if (msg.type === 'workflowApprove') engine.approve();
      // As the bridge does it: a parked step is approved, a running one stopped first.
      if (msg.type === 'workflowForceAdvance') engine.get().phase === 'running' ? engine.complete() : engine.approve();
      if (msg.type === 'workflowStartStep') engine.start();
      if (msg.type === 'setWorkflowStepOverrides' && msg.stepOverrides) engine.override(msg.stepOverrides);
      if (msg.type === 'setGoal' && msg.condition) engine.setGoal(msg.condition, msg.maxTurns ?? 10, msg.onMet ?? 'advance');
    };
    window.addEventListener('kubi:sent', hear);
    return () => window.removeEventListener('kubi:sent', hear);
  }, [engine]);

  const app = useMemo(
    () => (
      <StoreOverrides value={store}>
        <SessionView sessionId={TRY_SESSION_ID} onEditWorkflows={() => {}} />
      </StoreOverrides>
    ),
    [store],
  );

  return (
    <div className="wl-try">
      <div className="wl-guide">
        <UnstyledButton className="wl-over" onClick={() => engine.reset()}>
          <IconRotate size={13} />
          Start over
        </UnstyledButton>
        <PillSwitch
          aria-label="Width"
          items={[
            { value: 'full', label: 'Full' },
            { value: 'narrow', label: 'Narrow' },
            { value: 'phone', label: 'Phone' },
          ]}
          value={size}
          onChange={setSize}
        />
        <PillSwitch
          aria-label="Steps"
          items={[
            { value: 'three', label: '3 steps' },
            { value: 'six', label: '6 steps' },
            { value: 'ten', label: '10 steps' },
          ]}
          value={state.run}
          onChange={(which) => engine.reset(which)}
        />
        <Switch size="xs" label="Next step fails" checked={state.failNext} onChange={(e) => engine.setFailNext(e.currentTarget.checked)} />
      </div>
      <div className="wl-stage">
        <div
          className="wl-window"
          style={{ width: WIDTH[size], height, ['--lines-viewport' as string]: `${height}px` } as CSSProperties}
        >
          {size === 'phone' ? <PhoneLayout>{app}</PhoneLayout> : app}
        </div>
      </div>
    </div>
  );
}
