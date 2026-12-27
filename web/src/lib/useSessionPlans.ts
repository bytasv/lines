import { useMemo, useRef } from 'react';
import type { TranscriptEvent } from '@lines/shared';
import { useStore } from '../store';
import { plansOf, type SessionPlan } from './sessionPlans';

const NONE: SessionPlan[] = [];

/** Read once per transcript, however many places ask: the pane, its toggle, the card, a phone's bar. */
const read = new WeakMap<readonly TranscriptEvent[], Map<string, SessionPlan[]>>();

function samePlan(a: SessionPlan, b: SessionPlan): boolean {
  return (
    a.requestId === b.requestId &&
    a.title === b.title &&
    a.text === b.text &&
    a.planPath === b.planPath &&
    a.state === b.state &&
    a.pending === b.pending &&
    a.approvable === b.approvable &&
    a.planChat?.length === b.planChat?.length &&
    a.planChat?.at(-1) === b.planChat?.at(-1)
  );
}

/** The session's plans, oldest first (sessionPlans.ts). The same array until one of them changes. */
export function useSessionPlans(sessionId: string | null): SessionPlan[] {
  const events = useStore((s) => (sessionId ? s.transcripts[sessionId] : undefined));
  const mode = useStore((s) => (sessionId ? s.sessions[sessionId]?.permissionMode : undefined));
  const designing = useStore((s) => (sessionId ? s.sessions[sessionId]?.planDesign === true : false));
  const plans = useMemo(() => {
    if (!events || !mode) return NONE;
    let byMode = read.get(events);
    if (!byMode) read.set(events, (byMode = new Map()));
    const key = `${mode} ${designing}`;
    let found = byMode.get(key);
    if (!found) byMode.set(key, (found = plansOf(events, { permissionMode: mode, planDesign: designing })));
    return found;
  }, [events, mode, designing]);
  const last = useRef(plans);
  if (last.current !== plans && (last.current.length !== plans.length || !last.current.every((p, i) => samePlan(p, plans[i])))) {
    last.current = plans;
  }
  return last.current;
}
