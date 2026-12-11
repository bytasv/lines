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

const GLYPHS: Record<ProjectIcon, Icon> = {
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
  const current = project.icon ?? 'folder';
  return (
    <Popover opened={opened} onChange={(o) => !o && onClose()} position="right-start" withArrow shadow="md" width={252}>
      <Popover.Target>{children}</Popover.Target>
      <Popover.Dropdown onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Stack gap="xs">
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
                  data-color={project.color}
                  aria-label={name}
                  aria-pressed={name === current}
                  onClick={() => setAppearance(project, { icon: name === 'folder' ? null : name })}
                >
                  <Glyph size={15} stroke={2} />
                </UnstyledButton>
              );
            })}
          </SimpleGrid>
          <Text size="xs" fw={700} c="dimmed" tt="uppercase" mt={4}>
            Colour
          </Text>
          <Group gap={6}>
            {PROJECT_COLORS.map((color) => {
              const selected = (project.color ?? 'gray') === color;
              return (
                <Tooltip key={color} label={COLOR_LABEL[color]} openDelay={300}>
                  <UnstyledButton
                    className="lines-appearance-swatch"
                    style={{ background: `var(--mantine-color-${color}-6)` }}
                    aria-label={COLOR_LABEL[color]}
                    aria-pressed={selected}
                    onClick={() => setAppearance(project, { color: color === 'gray' ? null : color })}
                  >
                    {selected && <IconCheck size={12} stroke={3} color="white" />}
                  </UnstyledButton>
                </Tooltip>
              );
            })}
          </Group>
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
