import { useId, useState } from 'react';
import { SegmentedControl, Select } from '@mantine/core';
import type { PermissionMode, ReasoningEffort } from '@lines/shared';
import {
  capabilitiesForModel,
  CLAUDE_CODE_MODE_MIN_VERSION,
  compareVersions,
  providerForModel,
  REASONING_EFFORTS,
} from '@lines/shared';
import { useStore } from '../store';
import {
  AUTO_EFFORT,
  describedOptionRenderer,
  describedOptionStyles,
  effortSelectData,
  modelComboboxProps,
  modelSelectData,
  renderOptionWithDescription,
} from '../lib/modelSelect';
import { PERMISSION_MODE_SEGMENTS } from '../lib/permissionModes';
import { SettingsGroup, SettingsRow, SettingsSwitchRow } from './SettingsLayout';

const CONTROL_WIDTH = 240;

/** `onOpenUpdates` follows GuardAllowlistSection's `onOpenReview`: the pane that
 *  fixes a missing CLI is a sibling of this one, and only the parent can switch. */
export function SessionsSection({ onOpenUpdates }: { onOpenUpdates: () => void }) {
  const id = useId();
  // Controlled only so the warning icon can close it before the pane switches —
  // see the composer for why this is the prop and not an injected store.
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const models = useStore((s) => s.models);
  const openaiConnected = useStore((s) => s.openaiAuth?.loggedIn === true);
  const claudeCli = useStore((s) => s.claudeCli);
  const codexCli = useStore((s) => s.codexCli);
  const defaults = useStore((s) => s.newSessionDefaults);
  const setDefaults = useStore((s) => s.setNewSessionDefaults);
  const autoContinueInterrupted = useStore((s) => s.autoContinueInterrupted);
  const setAutoContinueInterrupted = useStore((s) => s.setAutoContinueInterrupted);
  const compressResponses = useStore((s) => s.compressResponses);
  const setCompressResponses = useStore((s) => s.setCompressResponses);
  const parallelAwareness = useStore((s) => s.parallelAwareness);
  const setParallelAwareness = useStore((s) => s.setParallelAwareness);
  const claudeCodeMode = useStore((s) => s.claudeCodeMode);
  const setClaudeCodeMode = useStore((s) => s.setClaudeCodeMode);
  const planReasoningEffort = useStore((s) => s.planReasoningEffort);
  const setPlanReasoningEffort = useStore((s) => s.setPlanReasoningEffort);
  const planModeRejectWrites = useStore((s) => s.planModeRejectWrites);
  const setPlanModeRejectWrites = useStore((s) => s.setPlanModeRejectWrites);
  const planModeAiReadCheck = useStore((s) => s.planModeAiReadCheck);
  const setPlanModeAiReadCheck = useStore((s) => s.setPlanModeAiReadCheck);
  const aiPermissionJudge = useStore((s) => s.aiPermissionJudge);
  const setAiPermissionJudge = useStore((s) => s.setAiPermissionJudge);
  const aiPermissionJudgeModel = useStore((s) => s.aiPermissionJudgeModel);
  const setAiPermissionJudgeModel = useStore((s) => s.setAiPermissionJudgeModel);
  const sessionTabsSync = useStore((s) => s.sessionTabsSync);
  const setSessionTabsSync = useStore((s) => s.setSessionTabsSync);

  // Same verdict the bridge reaches before setting the env var: a missing or
  // outdated CLI, or a known version below the Code Mode floor. Unknown (no
  // status yet, or a version the CLI would not report) leaves it enabled.
  const codeModeBlocked =
    claudeCli != null &&
    (claudeCli.state !== 'ok' ||
      (claudeCli.version != null && compareVersions(claudeCli.version, CLAUDE_CODE_MODE_MIN_VERSION) < 0));

  return (
    <>
      <SettingsGroup title="New session defaults">
        <SettingsRow
          label="Model"
          htmlFor={`${id}-model`}
          controlWidth={CONTROL_WIDTH}
          control={
            <Select
              id={`${id}-model`}
              // Both providers. An OpenAI model with no account connected is shown
              // disabled rather than hidden: hiding it leaves no clue the option
              // exists, and the Account pane is where the Connect button lives.
              data={modelSelectData(models, defaults.model, {
                ...(openaiConnected
                  ? {}
                  : { unavailable: { openai: 'Connect an OpenAI account in Account above' } }),
                // A CLI this machine doesn't have warns rather than blocks, exactly as
                // the composer's picker does: it is the prerequisite the app cannot fix,
                // and the icon leads to the Updates pane that can.
                warn: {
                  ...(claudeCli && claudeCli.state !== 'ok'
                    ? { anthropic: `Claude Code CLI is ${claudeCli.state === 'missing' ? 'not installed' : 'out of date'}` }
                    : {}),
                  ...(codexCli && codexCli.state !== 'ok'
                    ? { openai: `Codex CLI is ${codexCli.state === 'missing' ? 'not installed' : 'out of date'}` }
                    : {}),
                },
              })}
              dropdownOpened={modelDropdownOpen}
              onDropdownOpen={() => setModelDropdownOpen(true)}
              onDropdownClose={() => setModelDropdownOpen(false)}
              renderOption={describedOptionRenderer(() => {
                setModelDropdownOpen(false);
                onOpenUpdates();
              })}
              styles={describedOptionStyles}
              value={defaults.model}
              onChange={(v) => v && setDefaults({ ...defaults, model: v })}
              allowDeselect={false}
            />
          }
        />
        <SettingsRow
          label="Reasoning effort"
          description="How hard a new session thinks. Auto leaves it to the model."
          htmlFor={`${id}-effort`}
          controlWidth={CONTROL_WIDTH}
          control={
            <Select
              id={`${id}-effort`}
              // The chosen default model's own engine decides the vocabulary. The two
              // agree today; the capability is still what is asked, so they may not.
              data={effortSelectData(
                capabilitiesForModel(defaults.model, providerForModel).reasoningEfforts,
                defaults.reasoningEffort,
              )}
              renderOption={renderOptionWithDescription}
              value={defaults.reasoningEffort ?? AUTO_EFFORT}
              onChange={(v) =>
                v &&
                setDefaults({
                  ...defaults,
                  reasoningEffort: v === AUTO_EFFORT ? undefined : (v as ReasoningEffort),
                })
              }
              allowDeselect={false}
            />
          }
        />
        <SettingsRow
          label="Permission mode"
          controlWidth={CONTROL_WIDTH}
          control={
            <SegmentedControl
              size="xs"
              fullWidth
              data={PERMISSION_MODE_SEGMENTS}
              value={defaults.permissionMode}
              onChange={(v) => setDefaults({ ...defaults, permissionMode: v as PermissionMode })}
            />
          }
        />
      </SettingsGroup>

      {/* Global, not a newSessionDefaults member — hence its own group. Plan mode
          gets its own effort for the same reason codex keeps
          `plan_mode_reasoning_effort` in config rather than per thread: planning
          is the one turn worth paying more for regardless of the session. */}
      <SettingsGroup title="Plan mode">
        <SettingsRow
          label="Reasoning effort"
          description="Overrides every session's own effort on plan-mode turns, from the next turn. A level the session's engine lacks is ignored."
          htmlFor={`${id}-plan-effort`}
          controlWidth={CONTROL_WIDTH}
          control={
            <Select
              id={`${id}-plan-effort`}
              data={effortSelectData(REASONING_EFFORTS, planReasoningEffort)}
              renderOption={renderOptionWithDescription}
              value={planReasoningEffort ?? AUTO_EFFORT}
              onChange={(v) =>
                v && setPlanReasoningEffort(v === AUTO_EFFORT ? null : (v as ReasoningEffort))
              }
              allowDeselect={false}
            />
          }
        />
        <SettingsSwitchRow
          label="Auto-reject writes in plan mode"
          description="Deny edits and recognised writes instead of asking. Commands that can't be checked still ask. The agent keeps planning."
          checked={planModeRejectWrites}
          onChange={setPlanModeRejectWrites}
        />
        <SettingsSwitchRow
          label="Verify unrecognised commands with Claude Haiku"
          description="Shell commands the plan-mode check can't place are judged by Claude Haiku first, and run without a card if it calls them read-only. Recognised writes still follow the setting above. The command text comes from the agent and could try to mislead the judge, so a wrong approval is possible."
          checked={planModeAiReadCheck}
          onChange={setPlanModeAiReadCheck}
        />
      </SettingsGroup>

      <SettingsGroup title="AI permission judge">
        <SettingsSwitchRow
          label="Let an AI judge decide permission cards"
          description="In Assist, Manual and Plan, a call that would ask you goes to an AI judge first: safe calls run, unsafe ones are refused with its reason, and anything it can't decide still asks you. In Plan it approves reads only. Questions, plan approvals, UI picks, new MCP servers, Lines workflow changes, writes to hooks, settings or shell startup files, credential files, recipe sessions and Codex sessions always ask you. After 3 refusals in a row it pauses until you answer a card. The call text comes from the agent and could try to mislead the judge, so a wrong approval is possible."
          checked={aiPermissionJudge}
          onChange={setAiPermissionJudge}
        />
        <SettingsRow
          label="Judge model"
          description="The Claude model that decides. Each decision is one call to it."
          htmlFor={`${id}-judge-model`}
          controlWidth={CONTROL_WIDTH}
          control={
            <Select
              id={`${id}-judge-model`}
              data={modelSelectData(models, aiPermissionJudgeModel, { providers: ['anthropic'] })}
              renderOption={renderOptionWithDescription}
              comboboxProps={modelComboboxProps}
              value={aiPermissionJudgeModel}
              onChange={(v) => v && setAiPermissionJudgeModel(v)}
              allowDeselect={false}
              disabled={!aiPermissionJudge}
            />
          }
        />
      </SettingsGroup>

      {/* This device's choice, not a synced setting: turning it on is what puts
          the tab list in the synced settings in the first place. */}
      <SettingsGroup title="Tabs">
        <SettingsSwitchRow
          label="Sync open tabs across devices"
          description="Off: this browser keeps its own open tabs. On: the tab list follows you to every device with this on. A tab whose machine is offline stays open either way."
          checked={sessionTabsSync}
          onChange={setSessionTabsSync}
        />
      </SettingsGroup>

      {/* Global, not a newSessionDefaults member — hence its own group. */}
      <SettingsGroup title="Recovery">
        <SettingsSwitchRow
          label="Auto-continue interrupted turns"
          description="Resume a turn that died with the app instead of waiting for the Continue button"
          checked={autoContinueInterrupted}
          onChange={setAutoContinueInterrupted}
        />
        <SettingsSwitchRow
          label="Warn when sessions edit the same files"
          description="When two running sessions change the same file, both show a note and their agents are told"
          checked={parallelAwareness}
          onChange={setParallelAwareness}
        />
      </SettingsGroup>

      {/* Global, not a newSessionDefaults member — hence its own group. */}
      <SettingsGroup title="Replies">
        <SettingsSwitchRow
          label="Compress"
          description="Claude replies tersely, using fewer output tokens. Code, commits and security warnings stay in plain prose. Takes effect on each session's next fresh turn."
          checked={compressResponses}
          onChange={setCompressResponses}
        />
        <SettingsSwitchRow
          label="Code Mode (Experimental)"
          description={
            codeModeBlocked
              ? `Needs Claude Code ${CLAUDE_CODE_MODE_MIN_VERSION} or newer on this machine. Update it in Updates.`
              : 'Claude runs short scripts instead of one tool call at a time. Takes effect on each session\'s next fresh turn.'
          }
          checked={claudeCodeMode && !codeModeBlocked}
          disabled={codeModeBlocked}
          onChange={setClaudeCodeMode}
        />
      </SettingsGroup>
    </>
  );
}
