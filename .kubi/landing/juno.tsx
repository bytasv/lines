import type { ReactNode } from 'react';
import { IconCheck } from '@tabler/icons-react';
import './landing.css';

// "Juno", the made-up product the landing page's example session works on: a team
// calendar whose onboarding is redesigned three ways. Each screen is a proposal, so
// they share their buttons, choices and week, as a real app's screens would.

type Tone = 'deep' | 'sun' | 'empty';
/** Day (1 to 5), first row, how many rows, and its colour. */
type Event = [day: number, row: number, rows: number, tone?: Tone];

const TEAM_WEEK: Event[] = [
  [1, 1, 2],
  [1, 4, 2, 'deep'],
  [2, 2, 3, 'sun'],
  [3, 1, 1],
  [3, 3, 3, 'deep'],
  [4, 2, 2],
  [4, 5, 1, 'sun'],
  [5, 1, 3],
  [5, 5, 1],
];
const ROTA: Event[] = [
  [1, 1, 2, 'deep'],
  [2, 3, 2, 'deep'],
  [3, 1, 2, 'deep'],
  [4, 3, 2, 'deep'],
  [5, 1, 2, 'deep'],
];
const SPRINT: Event[] = [
  [1, 1, 1, 'sun'],
  [1, 2, 3],
  [2, 2, 3],
  [3, 2, 3],
  [4, 2, 3],
  [5, 2, 2],
  [5, 4, 1, 'sun'],
];
const BOOKINGS: Event[] = [
  [1, 2, 1],
  [2, 1, 1, 'deep'],
  [2, 3, 2],
  [4, 1, 2, 'sun'],
  [4, 4, 1],
  [5, 2, 2, 'deep'],
];

function Week({ events, days = true }: { events: Event[]; days?: boolean }) {
  return (
    <div className="juno-week">
      {days &&
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((day) => (
          <span className="juno-day" key={day}>
            {day}
          </span>
        ))}
      <div className="juno-slots">
        {events.map(([day, row, rows, tone]) => (
          <span
            key={`${day}-${row}`}
            className="juno-event"
            data-tone={tone}
            style={{ gridColumn: day, gridRow: `${row} / span ${rows}` }}
          />
        ))}
      </div>
    </div>
  );
}

function Task({ done, action, children }: { done?: boolean; action?: string; children: ReactNode }) {
  return (
    <div className="juno-task" data-done={done || undefined}>
      <span className="juno-check">{done && <IconCheck size={11} stroke={3.5} />}</span>
      <span className="juno-task-name">{children}</span>
      {action && <span className="juno-small-button">{action}</span>}
    </div>
  );
}

/** Asks only what the calendar needs to open. */
export function OneQuestion() {
  return (
    <div className="juno">
      <div className="juno-pad" style={{ flex: 1 }}>
        <span className="juno-soft">Juno</span>
        <span className="juno-title">What should your team see first?</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
          {['Who is working today', 'Who is away', 'What is booked'].map((label, i) => (
            <span className="juno-choice" data-on={i === 1 || undefined} key={label}>
              <span className="juno-radio" />
              {label}
            </span>
          ))}
        </div>
        <span className="juno-spacer" />
        <span className="juno-button">Open the calendar</span>
      </div>
    </div>
  );
}

/** Opens the calendar at once, with setup under it. `trimmed` is the version after the user's note. */
export function Checklist({ trimmed }: { trimmed?: boolean }) {
  return (
    <div className="juno">
      <Week events={TEAM_WEEK} />
      <div className="juno-pad" style={{ flex: 1, gap: 8, paddingTop: 18 }}>
        <span className="juno-title" style={{ fontSize: 18, lineHeight: '23px', marginBottom: 4 }}>
          Your week is ready
        </span>
        <Task done>Create your team</Task>
        <Task done>Import a calendar</Task>
        <Task action="Invite">Invite two people</Task>
        {!trimmed && <Task action="Upload">Add a photo</Task>}
        <Task action="Set">Set working hours</Task>
      </div>
    </div>
  );
}

/** Starts from a week that is already filled in. */
export function Templates() {
  return (
    <div className="juno">
      <div className="juno-pad" style={{ flex: 1 }}>
        <span className="juno-soft">Juno</span>
        <span className="juno-title">Start from a week that works</span>
        {(
          [
            ['Support rota', 'Shifts by day', ROTA],
            ['Product sprint', 'Focus time and reviews', SPRINT],
            ['Studio bookings', 'Rooms and people', BOOKINGS],
          ] as const
        ).map(([name, hint, events], i) => (
          <span className="juno-template" data-on={i === 0 || undefined} key={name}>
            <Week events={events as unknown as Event[]} days={false} />
            <span style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontWeight: 600 }}>{name}</span>
              <span className="juno-soft" style={{ fontSize: 12 }}>
                {hint}
              </span>
            </span>
          </span>
        ))}
        <span className="juno-spacer" />
        <span className="juno-button">Use this week</span>
      </div>
    </div>
  );
}
