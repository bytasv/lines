import { useState } from 'react';
import { Tooltip, type TooltipProps } from '@mantine/core';

/**
 * Mantine's Tooltip, except that pressing the control hides it: once you have
 * clicked, the label has done its job, so it stays hidden while the pointer
 * rests there and comes back only after the pointer leaves and re-enters.
 *
 * The press forces the tooltip closed (`opened={false}`) rather than just
 * hiding it with `disabled`. A disabled tooltip still counts as open in the
 * delay group, which would show the next control's tooltip with no delay.
 * Closing it resets the group, so the neighbour waits the full open delay.
 */
export function PressTooltip({ opened, onPointerDown, onPointerEnter, ...props }: TooltipProps) {
  const [pressed, setPressed] = useState(false);
  return (
    <Tooltip
      {...props}
      opened={pressed ? false : opened}
      onPointerDown={(e) => {
        setPressed(true);
        onPointerDown?.(e);
      }}
      onPointerEnter={(e) => {
        setPressed(false);
        onPointerEnter?.(e);
      }}
    />
  );
}
