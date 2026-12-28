import type { ReactNode } from 'react';
import { Menu } from '@mantine/core';
import { IconAbc, IconCalendar, IconCoin, IconSortAscending, IconSortDescending, type Icon } from '@tabler/icons-react';
import { SORT_FIELDS, sortFieldOf, type AssetSort, type SortField } from '../../lib/assets';
import { QuietMenu } from '../QuietMenu';

const ICONS: Record<SortField['id'], Icon> = { date: IconCalendar, name: IconAbc, cost: IconCoin };
const DIRECTIONS = [
  { way: 'asc', Icon: IconSortAscending },
  { way: 'desc', Icon: IconSortDescending },
] as const;

/** What there is to choose: by what, and which way round. The one that stands is chosen in both. */
function choicesOf(sort: AssetSort) {
  const field = sortFieldOf(sort);
  return {
    field,
    by: SORT_FIELDS.map((f) => ({ value: f === field ? sort : f[f.first], label: f.label, Icon: ICONS[f.id], on: f === field })),
    ways: DIRECTIONS.map(({ way, Icon }) => ({ value: field[way], label: field.words[way], Icon, on: field[way] === sort })),
  };
}

/** In a menu that has other things too, or a look of its own. `check` marks the ones that stand. */
export function SortItems({ sort, onChange, check, label = 'Sort by' }: { sort: AssetSort; onChange: (sort: AssetSort) => void; check: (on: boolean) => ReactNode; label?: string }) {
  const { by, ways } = choicesOf(sort);
  const item = ({ value, label: words, Icon, on }: (typeof by)[number]) => (
    <Menu.Item key={words} leftSection={<Icon size={14} />} rightSection={check(on)} onClick={() => onChange(value)}>
      {words}
    </Menu.Item>
  );
  return (
    <>
      <Menu.Label>{label}</Menu.Label>
      {by.map(item)}
      <Menu.Divider />
      {ways.map(item)}
    </>
  );
}

/** The order of a list of assets: its button says by what, and its icon which way. */
export function SortMenu({ sort, onChange }: { sort: AssetSort; onChange: (sort: AssetSort) => void }) {
  const { field, by, ways } = choicesOf(sort);
  const Way = ways.find((w) => w.on)!.Icon;
  const option = ({ value, label, Icon, on }: (typeof by)[number]) => ({ value, label, icon: <Icon size={14} />, on });
  return (
    <QuietMenu
      title="Sort"
      position="bottom-end"
      display={
        <>
          <Way size={14} />
          <span className="lines-gen-sort-word">{field.label}</span>
        </>
      }
      options={by.map(option)}
      more={ways.map(option)}
      onChange={(v) => onChange(v as AssetSort)}
    />
  );
}
