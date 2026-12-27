import { ProviderMark } from '../ProviderMark';
import { NEXT, NOW, type Agent } from './content';
import css from './agents.module.css';

/** An agent's own mark, in the app's colours: only the ones that work have one here (content.tsx, NEXT). */
const Named = ({ agent: { name, provider }, size }: { agent: Agent; size: number }) => (
  <span data-now={provider && ''}>
    {provider && <ProviderMark provider={provider} size={size} />}
    {name}
  </span>
);

/** All of them in one row, for under the first words. */
export const AgentRow = () => (
  <p className={css.row}>
    <small>Works with</small>
    {NOW.map((agent) => (
      <Named key={agent.name} agent={agent} size={15} />
    ))}
    <i />
    <small>Coming soon</small>
    {NEXT.map((agent) => (
      <Named key={agent.name} agent={agent} size={15} />
    ))}
  </p>
);

/** The same on a phone: what works today, and under it what is to come. */
export const AgentList = () => (
  <div className={css.list}>
    <small>Works with</small>
    <p>
      {NOW.map((agent) => (
        <Named key={agent.name} agent={agent} size={15} />
      ))}
    </p>
    <small>Coming soon</small>
    <p>
      {NEXT.map((agent) => (
        <Named key={agent.name} agent={agent} size={13} />
      ))}
    </p>
  </div>
);
