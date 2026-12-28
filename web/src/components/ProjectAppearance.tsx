import type { ReactNode } from 'react';
import { Box, Button, Group, Popover, SimpleGrid, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconBolt,
  IconBook,
  IconBrush,
  IconChartBar,
  IconCheck,
  IconCode,
  IconDatabase,
  IconDeviceMobile,
  IconFlask,
  IconFolder,
  IconPackage,
  IconRobot,
  IconRocket,
  IconServer,
  IconShield,
  IconTerminal2,
  IconWorld,
  type Icon,
} from '@tabler/icons-react';
import { PROJECT_COLORS, PROJECT_ICONS, type Project, type ProjectColor, type ProjectIcon } from '@lines/shared';
import { send } from '../ws';

/** The glyph for each icon name. Shared with the machine rail (MachineAppearance.tsx). */
export const GLYPHS: Record<ProjectIcon, Icon> = {
  folder: IconFolder,
  terminal: IconTerminal2,
  code: IconCode,
  world: IconWorld,
  'device-mobile': IconDeviceMobile,
  server: IconServer,
  database: IconDatabase,
  brush: IconBrush,
  book: IconBook,
  flask: IconFlask,
  rocket: IconRocket,
  package: IconPackage,
  robot: IconRobot,
  shield: IconShield,
  chart: IconChartBar,
  bolt: IconBolt,
};

const COLOR_LABEL: Record<ProjectColor, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  violet: 'Violet',
  pink: 'Pink',
};

/** The project's chip: its icon (the folder when it has none) in its colour. */
export function ProjectChip({ project, size = 13 }: { project: Project; size?: number }) {
  const Glyph = GLYPHS[project.icon ?? 'folder'] ?? IconFolder;
  return (
    <Box className="lines-project-icon" data-color={project.color} component="span">
      <Glyph size={size} stroke={2} />
    </Box>
  );
}

function setAppearance(project: Project, patch: { icon?: ProjectIcon | null; color?: ProjectColor | null }) {
  send({ type: 'setProjectAppearance', project: project.path, ...patch });
}

/** One round swatch per colour a user may give something, the chosen one ticked. */
export function ColorSwatches({ value, onChange }: { value: ProjectColor; onChange: (color: ProjectColor) => void }) {
  return (
    <Group gap={6}>
      {PROJECT_COLORS.map((c) => (
        <Tooltip key={c} label={COLOR_LABEL[c]} openDelay={300}>
          <UnstyledButton
            className="lines-appearance-swatch"
            style={{ background: `var(--mantine-color-${c}-6)` }}
            aria-label={COLOR_LABEL[c]}
            aria-pressed={value === c}
            onClick={() => onChange(c)}
          >
            {value === c && <IconCheck size={12} stroke={3} color="white" />}
          </UnstyledButton>
        </Tooltip>
      ))}
    </Group>
  );
}

/**
 * The icon grid and colour swatches, as the "Icon & colour…" popovers show
 * them. `onChange` gets one field per pick; null is the default (no icon, no
 * colour). `defaultIcon` is the icon that counts as "none".
 */
export function AppearancePicker({
  icon,
  color,
  defaultIcon = 'folder',
  onChange,
}: {
  icon: ProjectIcon | null | undefined;
  color: ProjectColor | null | undefined;
  defaultIcon?: ProjectIcon | null;
  onChange: (patch: { icon?: ProjectIcon | null; color?: ProjectColor | null }) => void;
}) {
  const current = icon ?? defaultIcon;
  return (
    <>
      <Text size="xs" fw={700} c="dimmed" tt="uppercase">
        Icon
      </Text>
      <SimpleGrid cols={8} spacing={4} verticalSpacing={4}>
        {PROJECT_ICONS.map((name) => {
          const Glyph = GLYPHS[name];
          return (
            <UnstyledButton
              key={name}
              className="lines-appearance-icon"
              data-selected={name === current || undefined}
              data-color={color ?? undefined}
              aria-label={name}
              aria-pressed={name === current}
              onClick={() =>
                // Without a default icon, a second click on the chosen one clears it.
                onChange({ icon: name === defaultIcon || (defaultIcon === null && name === current) ? null : name })
              }
            >
              <Glyph size={15} stroke={2} />
            </UnstyledButton>
          );
        })}
      </SimpleGrid>
      <Text size="xs" fw={700} c="dimmed" tt="uppercase" mt={4}>
        Colour
      </Text>
      <ColorSwatches value={color ?? 'gray'} onChange={(c) => onChange({ color: c === 'gray' ? null : c })} />
    </>
  );
}

/**
 * "Icon & colour…": a grid of icons and a row of swatches, anchored to the
 * project's chip. Each pick is sent at once and saved on the machine with the
 * project, so every browser and phone shows the same chip.
 */
export function ProjectAppearancePopover({
  project,
  opened,
  onClose,
  children,
}: {
  project: Project;
  opened: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Popover opened={opened} onChange={(o) => !o && onClose()} position="right-start" withArrow shadow="md" width={252}>
      <Popover.Target>{children}</Popover.Target>
      <Popover.Dropdown onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Stack gap="xs">
          <AppearancePicker
            icon={project.icon}
            color={project.color}
            onChange={(patch) => setAppearance(project, patch)}
          />
          <Group justify="space-between" mt={4}>
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              disabled={!project.icon && !project.color}
              onClick={() => setAppearance(project, { icon: null, color: null })}
            >
              Reset to folder
            </Button>
            <Button size="compact-xs" variant="default" onClick={onClose}>
              Done
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
