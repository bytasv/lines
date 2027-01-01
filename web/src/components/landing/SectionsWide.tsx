import { memo, useContext, type ReactNode } from 'react';
import { IconLock } from '@tabler/icons-react';
import { ProviderMark } from '../ProviderMark';
import { GetTheApp, Site } from './buttons';
import { Closing } from './Closing';
import { COMPARE, DATA, FOOT, GROUPS, MADE, NOW, SMALL, START, type Feature, type Part } from './content';
import {
  AgentsArt,
  BranchArt,
  DevicesArt,
  GoalArt,
  InboxArt,
  LogoArt,
  MadeArt,
  NotesArt,
  PlanArt,
  PushArt,
  RewindArt,
  SameArt,
  Stars,
  StepsArt,
  SwitchArt,
  TerminalsArt,
  ThreadArt,
  TogetherArt,
  TunnelArt,
  UsageArt,
  VoiceArt,
  WalledArt,
} from './drawings';
import { Mark } from './pictures';
import { bend } from './scroll';
import { Shown } from './Shown';
import css from './SectionsWide.module.css';

/*
 * The landing page after its story, on a computer, on the same two columns: what the clock was in says
 * what each part is about, and what the story was told in shows it. First what else there is, by what it
 * does for you, each with a drawing (drawings.tsx). Then where your data goes, how it compares, where
 * it is made, how to start, and the logo.
 */

/** Each feature's drawing. */
const ART: Record<string, ReactNode> = {
  inbox: <InboxArt />,
  push: <PushArt />,
  goal: <GoalArt />,
  voice: <VoiceArt />,
  agents: <AgentsArt />,
  steps: <StepsArt />,
  switch: <SwitchArt />,
  branch: <BranchArt />,
  rewind: <RewindArt />,
  usage: <UsageArt />,
  same: <SameArt />,
  notes: <NotesArt />,
  plan: <PlanArt />,
  devices: <DevicesArt />,
  tunnel: <TunnelArt />,
};

/** A part of the page: what it is about on the left, and it. */
const Section = ({ id, title, text, children }: { id?: Part | typeof MADE.id; title: string; text: ReactNode; children: ReactNode }) => (
  <section id={id}>
    <div className={css.about}>
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
    <div>{children}</div>
  </section>
);

const Tiles = ({ features }: { features: Feature[] }) => (
  <div className={css.tiles}>
    {features.map(({ id, span, title, text }) => (
      <article key={id} style={{ gridColumn: `span ${span}` }}>
        {ART[id]}
        <div data-wide={span === 12 || undefined}>
          <h3>{title}</h3>
          <p>{text}</p>
        </div>
      </article>
    ))}
  </div>
);

/** The size of a picture there, how far it is to the next, and how wide the column is: it changes sides from one to the next. */
const ROWS = { h: 360, gap: 64, w: 1076, sides: [280, 1076 - 280] as [number, number] };

const Small = () => (
  <Section title={SMALL.title} text={SMALL.text}>
    <div className={css.turns}>
      <ThreadArt rows={SMALL.things.length} row={ROWS.h} gap={ROWS.gap} w={ROWS.w} sides={ROWS.sides} />
      {SMALL.things.map(({ id, title, text, picture }) => (
        <article key={id}>
          <Shown name={id} alt={picture} />
          <div>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        </article>
      ))}
    </div>
  </Section>
);

// --- where your data goes ---------------------------------------------------------------

/** A row of where it goes, and how far the lines run to them. */
const ROW = 104;
const REACH = 112;

const Data = () => (
  <Section id="data" title={DATA.title} text={DATA.text}>
    <div className={css.data}>
      <div className={css.machine}>
        <Mark size={16} />
        <strong>{DATA.machine}</strong>
        {NOW.map(({ name, provider }) => (
          <span key={name}>
            <ProviderMark provider={provider} size={13} />
            {name}
          </span>
        ))}
        <small>{DATA.stays.label}</small>
        <ul>
          {DATA.stays.what.map((what) => (
            <li key={what}>{what}</li>
          ))}
        </ul>
      </div>
      <svg width={REACH} height={ROW * DATA.goes.length} aria-hidden="true">
        {DATA.goes.map(({ to }, i) => (
          // The two outer ones turn first, so that none of them cross.
          <path key={to} d={bend(0, (ROW * DATA.goes.length) / 2 + (i - 1.5) * 10, REACH, ROW * (i + 0.5), 22, i % 3 ? 58 : 44)} />
        ))}
      </svg>
      <ul>
        {DATA.goes.map(({ to, what, sealed }) => (
          <li key={to}>
            {sealed && (
              <span aria-hidden="true">
                <IconLock size={12} stroke={1.8} />
              </span>
            )}
            <strong>{to}</strong>
            <p>{what}</p>
          </li>
        ))}
      </ul>
    </div>
    <p className={css.links}>
      {DATA.links.map(([name, href]) => (
        <a key={name} href={href} target="_blank" rel="noreferrer">
          {name}
        </a>
      ))}
    </p>
  </Section>
);

// --- compared ---------------------------------------------------------------------------------

const WAYS: Record<string, ReactNode> = { terminals: <TerminalsArt />, walled: <WalledArt />, together: <TogetherArt /> };

/** A table drawn as a grid, with its last way a card of its own that goes on to a button under it. */
const Compare = () => (
  <Section id="compare" title={COMPARE.title} text={COMPARE.text}>
    <div className={css.ways}>
      <div role="table" aria-label={COMPARE.title}>
        <div role="row">
          <span role="cell" />
          {COMPARE.ways.map(({ id, name, feel }) => (
            <div key={id} role="columnheader" aria-label={name}>
              {WAYS[id]}
              <h3>{name}</h3>
              <p>{feel}</p>
            </div>
          ))}
        </div>
        {COMPARE.week.map(([when, ...ways]) => (
          <div key={when} role="row">
            <strong role="rowheader">{when}</strong>
            {ways.map((way) => (
              <span key={way} role="cell">
                {way}
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className={css.free}>
        <h3>{COMPARE.free.title}</h3>
        <p>{COMPARE.free.text}</p>
      </div>
      <div className={css.go}>
        <GetTheApp size="sm" fullWidth />
      </div>
    </div>
  </Section>
);

const Made = () => (
  <Section id={MADE.id} title={MADE.title} text={MADE.text}>
    <div className={css.made}>
      <MadeArt />
      <ul>
        {MADE.facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </div>
  </Section>
);

/** A tablet on its side is as wide as a computer, and still has to get to one first. */
function Start() {
  const { title, steps } = useContext(Site).handheld ? START.phone : START.computer;
  return (
    <Section id="start" title={title} text={START.text}>
      <ol className={css.start} style={{ gridTemplateColumns: `repeat(${steps.length}, 1fr)` }}>
        {steps.map(([Glyph, name, text]) => (
          <li key={name}>
            <span aria-hidden="true">
              <Glyph size={15} stroke={1.5} />
            </span>
            <strong>{name}</strong>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

const Foot = () => (
  <footer className={css.foot}>
    <span>{FOOT.marks}</span>
    <p>
      <Stars />
      {MADE.title}
    </p>
    {FOOT.links.map(([name, href]) => (
      <a key={name} href={href} target="_blank" rel="noreferrer">
        {name}
      </a>
    ))}
  </footer>
);

/** It does not change with the scroll, and it is long: the page draws it once. */
export const SectionsWide = memo(function SectionsWide() {
  return (
    <div className={css.sections}>
      {GROUPS.map(({ title, text, features }, i) => (
        <Section key={title} id={i ? undefined : 'features'} title={title} text={text}>
          <Tiles features={features} />
        </Section>
      ))}
      <Small />
      <Data />
      <Compare />
      <Made />
      <Start />
      <div className={css.last}>
        <LogoArt w={1312} h={452} />
        <Closing />
      </div>
      <Foot />
    </div>
  );
});
