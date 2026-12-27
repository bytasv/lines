import { useState } from 'react';
import {
  Check,
  DAYS,
  Face,
  FRESH,
  Invite,
  Mini,
  NOW,
  SPRINT,
  SetUp,
  TEMPLATES,
  clock,
  eventsOf,
  part,
  type PageProps,
} from './Juno';
import css from './Juno.module.css';

/** Juno on a phone: the same three ways out, prototype and clicks (`Play`), laid out for a thumb. This large, before scaling. */
export const JUNO_PHONE = { w: 350, h: 400 };
const LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

/** A day at once, with what is left to set up under it. It answers taps as the page does. */
export function JunoPhone({ play, on = () => {}, under, again }: PageProps) {
  const { inviting, invited, hours, open } = play;
  const [day, setDay] = useState(NOW.day);
  const events = eventsOf(play);
  const listOf = (of: number) =>
    events
      .filter((e) => e.day === of)
      .sort((a, b) => a.from - b.from)
      .map(({ title, from, tone, who, fresh }) => (
        <li key={title} data-tone={fresh ? 'mint' : tone}>
          <span>{clock(from)}</span>
          <i />
          <b>{title}</b>
          <small>{who}</small>
        </li>
      ));
  return (
    <div className={`${css.juno} ${css.phone}`} data-behind={inviting || undefined} data-open={open || undefined} data-under={under}>
      <div className={css.all}>
        <div className={`${css.phoneTop} ${css.part}`} style={part(1)}>
          <span className={css.mark} />
          <b>Juno</b>
          <span className={css.faces}>
            {invited.map((who) => (
              <Face key={who} who={who} fresh />
            ))}
            <Face who="ines" />
            <Face who="sam" />
          </span>
        </div>
        <div className={`${css.phoneDays} ${css.part}`} style={part(2)}>
          {DAYS.map((name, i) => (
            <button key={name} type="button" aria-pressed={i === day} data-today={i === NOW.day || undefined} onClick={() => setDay(i)}>
              {name}
              <b>{8 + i}</b>
              <span>
                {events
                  .filter((e) => e.day === i)
                  .map((e) => (
                    <i key={e.title} data-tone={e.tone} data-new={e.fresh || undefined} />
                  ))}
              </span>
            </button>
          ))}
        </div>
        <ul className={`${css.phoneAgenda} ${css.part}`} style={part(3)}>
          {listOf(day)}
          {hours && (
            <li key="off" className={css.phoneOff}>
              <span>17:00</span>
              <i />
              <b>Done for the day</b>
            </li>
          )}
          {/* With nothing left to set up there is room for the day after. */}
          {open && day + 1 < DAYS.length && (
            <>
              <li className={css.phoneAfter}>{day === NOW.day ? 'Tomorrow' : LONG[day + 1]}</li>
              {listOf(day + 1)}
            </>
          )}
        </ul>
        <div className={css.phoneSet}>
          <div>
            <SetUp play={play} on={on} nth={5} short />
          </div>
        </div>
      </div>
      <Invite play={play} on={on} />
      {open && again && (
        <button type="button" className={css.again} onClick={() => on(FRESH)}>
          Start again
        </button>
      )}
    </div>
  );
}

/** Asks only what the calendar needs to open. */
export const JunoPhoneQuestion = () => (
  <div className={`${css.juno} ${css.phone} ${css.phoneAsk}`}>
    <span className={`${css.mark} ${css.part}`} style={part(1)} />
    <h2 className={css.part} style={part(2)}>
      What should your team see first?
    </h2>
    <div className={css.phonePicks}>
      {['Who is working', 'Who is away', 'What is booked'].map((label, i) => (
        <span key={label} className={`${css.glass} ${css.part}`} style={part(3 + i)} data-on={i === 0 || undefined}>
          {label}
          <Check on={i === 0} />
        </span>
      ))}
    </div>
    <span className={`${css.primary} ${css.part}`} style={part(6)}>
      Continue
    </span>
  </div>
);

/** Starts from a week that is already filled in. */
export const JunoPhoneTemplates = () => (
  <div className={`${css.juno} ${css.phone} ${css.phoneFrom}`}>
    <h2 className={css.part} style={part(1)}>
      Start from a week that works
    </h2>
    <div className={`${css.phoneWeek} ${css.glass} ${css.part}`} style={part(2)}>
      <Mini dabs={SPRINT} />
    </div>
    <div className={css.weeks}>
      {TEMPLATES.slice(0, 2).map(([name, hint], i) => (
        <span key={name} className={css.part} style={part(3 + i)} data-on={i === 1 || undefined}>
          <b>{name}</b>
          <span>{hint}</span>
        </span>
      ))}
    </div>
    <span className={`${css.primary} ${css.part}`} style={part(6)}>
      Use this week
    </span>
  </div>
);
