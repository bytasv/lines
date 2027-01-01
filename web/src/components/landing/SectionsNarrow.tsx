import { memo, useContext, useState, type CSSProperties, type ReactNode } from 'react';
import { IconLock } from '@tabler/icons-react';
import { ProviderMark } from '../ProviderMark';
import { GetTheApp, Site } from './buttons';
import { Closing } from './Closing';
import { COMPARE, DATA, FOOT, GROUPS, MADE, NOW, SMALL, START, type Part } from './content';
import {
  AgentsPhone,
  BranchArt,
  CARD,
  DevicesArt,
  GoalArt,
  InboxArt,
  MadeArt,
  NotesArt,
  PlanArt,
  PushArt,
  RewindArt,
  SameArt,
  Stars,
  StepsArt,
  SwitchArt,
  TunnelArt,
  UsageArt,
  VoiceArt,
} from './drawings';
import { Mark } from './pictures';
import { Shown } from './Shown';
import { Swipe } from './Swipe';
import css from './SectionsNarrow.module.css';

/*
 * The landing page after its story, on a phone. The words are the ones a computer shows (content.tsx).
 * What is a row of tiles there is one card at a time here, and the next one shows at the edge. The
 * comparison is with one way at a time, and the steps start with getting the page to a computer.
 */

/** The room a drawing has on a card. */
const ROOM = 172;

/** A stretch of a drawing made for a wider page, as large as a card is wide. */
function Cut({ from, to, children }: { from: number; to: number; children: ReactNode }) {
  const zoom = CARD / (to - from);
  return (
    <div className={css.cut} style={{ width: CARD, height: ROOM }}>
      <div style={{ translate: `${-from * zoom}px 0`, scale: String(zoom) }}>{children}</div>
    </div>
  );
}

/** What a phone shows of each feature's drawing: a stretch of it, or one of its own. */
const ART: Record<string, ReactNode> = {
  inbox: <Cut from={240} to={610}><InboxArt /></Cut>,
  push: <Cut from={44} to={404}><PushArt /></Cut>,
  goal: <Cut from={20} to={424}><GoalArt /></Cut>,
  voice: <VoiceArt phone />,
  agents: <AgentsPhone />,
  steps: <Cut from={124} to={498}><StepsArt /></Cut>,
  switch: <Cut from={24} to={424}><SwitchArt /></Cut>,
  branch: <Cut from={0} to={358}><BranchArt /></Cut>,
  rewind: <Cut from={0} to={358}><RewindArt /></Cut>,
  usage: <Cut from={0} to={358}><UsageArt /></Cut>,
  same: <SameArt phone />,
  notes: <Cut from={194} to={604}><NotesArt /></Cut>,
  plan: <Cut from={24} to={424}><PlanArt /></Cut>,
  devices: <Cut from={50} to={484}><DevicesArt /></Cut>,
  tunnel: <Cut from={24} to={424}><TunnelArt /></Cut>,
};

const Head = ({ title, text }: { title: string; text: ReactNode }) => (
  <div className={css.head}>
    <h2>{title}</h2>
    <p>{text}</p>
  </div>
);

interface CardProps {
  title: string;
  text: ReactNode;
  art: ReactNode;
  /** As wide as the page is: it can be dragged in without swiping a row. */
  wide?: boolean;
}

const Card = ({ title, text, art, wide }: CardProps) => (
  <article className={css.card} data-wide={wide || undefined}>
    <div>{art}</div>
    <h3>{title}</h3>
    <p>{text}</p>
  </article>
);

/** One card at a time, and where in the row it is. */
function Shelf({ label, cards }: { label: string; cards: (CardProps & { id: string })[] }) {
  const [at, setAt] = useState(0);
  return (
    <>
      <Swipe className={css.shelf} label={label} onAt={setAt}>
        {cards.map(({ id, ...card }) => (
          <Card key={id} {...card} />
        ))}
      </Swipe>
      <div className={css.dots} aria-hidden="true">
        {cards.map(({ id }, i) => (
          <i key={id} data-on={i === at || undefined} />
        ))}
      </div>
    </>
  );
}

const Group = ({ of: { title, text, features }, id }: { of: (typeof GROUPS)[number]; id?: Part }) => {
  const cards = features.map((feature) => ({ ...feature, art: ART[feature.id] }));
  return (
    <section id={id}>
      <Head title={title} text={text} />
      {cards
        .filter(({ span }) => span === 12)
        .map((card) => (
          <Card key={card.id} {...card} wide />
        ))}
      <Shelf label={title} cards={cards.filter(({ span }) => span < 12)} />
    </section>
  );
};

const Small = () => (
  <section>
    <Head title={SMALL.title} text={SMALL.text} />
    <Shelf
      label={SMALL.title}
      cards={SMALL.things.map(({ picture, ...thing }) => ({ ...thing, art: <Shown name={thing.id} alt={picture} phone /> }))}
    />
  </section>
);

const Data = () => (
  <section id="data">
    <Head title={DATA.title} text={DATA.text} />
    <div className={css.data}>
      <div className={css.machine}>
        <strong>
          <Mark size={13} />
          {DATA.machine}
        </strong>
        <p>
          {NOW.map(({ name, provider }) => (
            <span key={name}>
              <ProviderMark provider={provider} size={13} />
              {name}
            </span>
          ))}
        </p>
        <small>{DATA.stays.label}</small>
        <ul>
          {DATA.stays.what.map((what) => (
            <li key={what}>{what}</li>
          ))}
        </ul>
      </div>
      <ul>
        {DATA.goes.map(({ to, what, sealed }, i) => (
          // One line each, side by side where they leave it: the last is the furthest out, so none of them cross.
          <li key={to} style={{ '--i': i } as CSSProperties}>
            {sealed && (
              <span aria-hidden="true">
                <IconLock size={11} stroke={1.8} />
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
  </section>
);

function Compare() {
  const [way, setWay] = useState(0);
  const others = COMPARE.ways.slice(0, -1);
  const lines = COMPARE.ways[others.length];
  return (
    <section id="compare">
      <Head title={COMPARE.title} text={COMPARE.pick} />
      <div className={css.pick} role="group" aria-label="What you use now">
        {others.map(({ id, name }, i) => (
          <button key={id} type="button" aria-pressed={i === way} onClick={() => setWay(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className={css.versus} role="table" aria-label={`${others[way].name} next to ${lines.name}`}>
        <div role="row">
          <b role="columnheader">{others[way].name}</b>
          <b role="columnheader">{lines.name}</b>
        </div>
        {COMPARE.week.map(([when, ...ways]) => (
          <div key={when} role="row">
            <small role="rowheader">{when}</small>
            <p role="cell">{ways[way]}</p>
            <p role="cell">{ways[others.length]}</p>
          </div>
        ))}
      </div>
      <h3>{COMPARE.free.title}</h3>
      <p>{COMPARE.free.text}</p>
      <GetTheApp size="md" fullWidth />
    </section>
  );
}

const Made = () => (
  <section id={MADE.id}>
    <Head title={MADE.title} text={MADE.text} />
    <div className={css.made}>
      <MadeArt phone />
      <ul>
        {MADE.facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </div>
  </section>
);

/** Whoever reads this on a phone has to get to a computer first. In a narrow window they are at one. */
function Start() {
  const { title, steps } = useContext(Site).handheld ? START.phone : START.computer;
  return (
    <section id="start">
      <Head title={title} text={START.text} />
      <ol className={css.steps}>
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
    </section>
  );
}

const Foot = () => (
  <footer className={css.foot}>
    <p>
      {FOOT.links.map(([name, href]) => (
        <a key={name} href={href} target="_blank" rel="noreferrer">
          {name}
        </a>
      ))}
    </p>
    <small>{FOOT.marks}</small>
    <small>
      <Stars />
      {MADE.title}
    </small>
  </footer>
);

/** `w` is how wide its column is. It does not change with the scroll, and it is long: the page draws it once. */
export const SectionsNarrow = memo(function SectionsNarrow({ w }: { w: number }) {
  /** A card leaves some of the next one in sight, and what is drawn on it goes along with how wide it is. */
  const card = Math.min(CARD, w - 38);
  return (
    <div className={css.sections} style={{ '--card': `${card}px`, '--card-art': card / CARD, '--wide-art': (w - 40) / 350 } as CSSProperties}>
      {GROUPS.map((group, i) => (
        <Group key={group.title} of={group} id={i ? undefined : 'features'} />
      ))}
      <Small />
      <Data />
      <Compare />
      <Made />
      <Start />
      <Closing phone />
      <Foot />
    </div>
  );
});
