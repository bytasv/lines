import { Text } from '@mantine/core';
import type { ComboboxItem, SelectProps } from '@mantine/core';
import type { ModelOption, ModelProvider, ReasoningEffort } from '@lines/shared';
import { capabilitiesFor } from '@lines/shared';
import { AUTO_EFFORT } from './autoEffort.ts';

/** Any Select item that renders a dimmed second line under its label. */
export interface DescribedItem extends ComboboxItem {
  description?: string;
  /**
   * What is wrong with this option, with a warning icon and in place of the
   * description — attached to the *specific* models it applies to rather
   * than announced beside the control for all of them.
   */
  warning?: string;
  /** The warning has somewhere to lead (Settings → Updates), so picking the row
   *  goes there. Set for `warn` reasons, not for `unavailable`
   *  ones: an account to connect is not fixed in the Updates pane. */
  warningActionable?: boolean;
  /** Effort options: what Auto comes to, and its name, which a menu shows as a hint beside "Auto". */
  level?: ReasoningEffort;
  levelName?: string;
}

/** Widen the dropdown for narrow described Selects without widening the input. */
export const modelComboboxProps = { width: 240, position: 'bottom-start' as const };

export interface ModelSelectOptions {
  /**
   * Which providers this call site may offer. Absent = all of them.
   *
   * A filter rather than a per-component `models.filter(...)`, because this module
   * is the single entry point every model Select goes through — a second place
   * that decides what a picker may show is how the four call sites drift.
   */
  providers?: ModelProvider[];
  /**
   * Providers to render present but disabled, with the reason in the option's
   * warning tooltip. For "you could use this, once you connect an account" —
   * hiding it would leave no clue the model exists.
   */
  unavailable?: Partial<Record<ModelProvider, string>>;
  /**
   * Providers blocked by something the *machine* is missing rather than something
   * the app decides — a CLI that is not installed. Disabled exactly like
   * `unavailable`; what differs is that the row leads to Settings → Updates, which
   * is the pane that fixes it.
   */
  warn?: Partial<Record<ModelProvider, string>>;
}

/** A model's provider, with the same "absent means anthropic" default the type has. */
function providerOf(model: ModelOption): ModelProvider {
  return model.provider ?? 'anthropic';
}

export function modelSelectData(
  models: ModelOption[],
  ensureId?: string,
  opts: ModelSelectOptions = {},
): DescribedItem[] {
  const allowed = opts.providers;
  const data: DescribedItem[] = models
    .filter((m) => !allowed || allowed.includes(providerOf(m)))
    .map((m) => {
      const provider = providerOf(m);
      const blocked = opts.unavailable?.[provider];
      const machineBlocked = opts.warn?.[provider];
      // A rule the app decides outranks a machine prerequisite: it is the reason
      // the option cannot be taken even once the CLI is installed.
      const warning = blocked ?? machineBlocked;
      return {
        value: m.id,
        label: m.label,
        // The model's own description stays: what it *is* does not change because
        // this machine cannot run it. The reason rides `warning` instead.
        description: m.description,
        ...(warning ? { disabled: true, warning } : {}),
        ...(!blocked && machineBlocked ? { warningActionable: true } : {}),
      };
    });
  // The stored id, whatever it is: an unknown, filtered-out or retired model must
  // render as a disabled row rather than leave the Select blank.
  if (ensureId && !data.some((m) => m.value === ensureId)) {
    data.push({ value: ensureId, label: ensureId, description: 'No longer available', disabled: true });
  }
  return data;
}

// Defined JSX-free so stepOverrides.ts (unit-tested from server/) can import it.
export { AUTO_EFFORT };

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

/**
 * Effort options for one engine, weakest first, led by Auto.
 *
 * Takes the provider's own list (`ProviderCapabilities.reasoningEfforts`) rather
 * than a vendor's vocabulary spelt out at the call site — same reason
 * {@link modelSelectData} takes the model list: this module is the single entry
 * point every described Select goes through.
 */
export function effortSelectData(
  efforts: readonly ReasoningEffort[],
  ensureValue?: string,
  /** What Auto comes to on the model at hand; absent where there is no one model. */
  auto?: ReasoningEffort,
): DescribedItem[] {
  const data: DescribedItem[] = [
    auto
      ? { value: AUTO_EFFORT, label: `Auto · ${EFFORT_LABELS[auto]}`, description: 'Set for the model', level: auto, levelName: EFFORT_LABELS[auto] }
      : { value: AUTO_EFFORT, label: 'Auto', description: 'Set for the model' },
    ...efforts.map((e) => ({ value: e, label: EFFORT_LABELS[e] })),
  ];
  // Same trick modelSelectData uses: a stored level this provider no longer
  // offers renders as a disabled row instead of blanking the Select.
  if (ensureValue && !data.some((e) => e.value === ensureValue)) {
    data.push({ value: ensureValue, label: ensureValue, description: 'Not available here', disabled: true });
  }
  return data;
}

/** What a workflow step may be set to: a step runs on Claude only (an OpenAI
 *  model on a step is a validation error), so codex's `minimal` is unreachable. */
export const STEP_EFFORTS = capabilitiesFor('anthropic').reasoningEfforts;

/** The option renderer of the effort and permission Selects. Models have their own menu: `ChatModelMenu`. */
export const renderOptionWithDescription: SelectProps['renderOption'] = ({ option }) => {
  const item = option as DescribedItem;
  return (
    <div>
      <Text size="sm">
        {item.levelName ? 'Auto' : item.label}
        {item.levelName && (
          <Text span size="xs" c="dimmed" ml={6}>
            {item.levelName}
          </Text>
        )}
      </Text>
      {item.description && (
        <Text size="xs" c="dimmed">
          {item.description}
        </Text>
      )}
    </div>
  );
};
