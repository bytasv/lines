import { useStore } from '../store';
import { SettingsGroup, SettingsSwitchRow } from './SettingsLayout';

export function TranscriptSection() {
  const quickReplies = useStore((s) => s.quickReplies);
  const setQuickReplies = useStore((s) => s.setQuickReplies);
  const suggestedReplies = useStore((s) => s.suggestedReplies);
  const setSuggestedReplies = useStore((s) => s.setSuggestedReplies);

  return (
    <SettingsGroup>
      <SettingsSwitchRow
        label="Quick replies"
        description="Show a short version of replies and plans first. Turn this off to read them in full."
        checked={quickReplies}
        onChange={setQuickReplies}
      />
      <SettingsSwitchRow
        label="Suggested replies"
        description="Show up to three responses you can tap when the agent waits for an answer."
        checked={suggestedReplies}
        onChange={setSuggestedReplies}
      />
    </SettingsGroup>
  );
}
