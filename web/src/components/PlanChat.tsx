import { Badge, Box, Paper, Stack, Text } from '@mantine/core';
import type { PlanChatEventData } from '@lines/shared';
import { Markdown } from './Markdown';
import { PromptAuthor } from './PromptAuthor';

/** One question with whatever came back for it. */
interface Exchange {
  askId: string;
  question?: PlanChatEventData;
  reply?: PlanChatEventData;
}

function exchangesOf(entries: PlanChatEventData[]): Exchange[] {
  const byId = new Map<string, Exchange>();
  for (const entry of entries) {
    if (entry.role === 'partial') continue;
    const ex = byId.get(entry.askId) ?? { askId: entry.askId };
    if (entry.role === 'question') ex.question = entry;
    else ex.reply = entry;
    byId.set(entry.askId, ex);
  }
  return [...byId.values()];
}

/**
 * The questions asked about a plan in a side chat of its own, to read only. Questions
 * go into the session's chat now; these are from before that, or from an older client.
 */
export function PlanChat({ entries }: { entries: PlanChatEventData[] }) {
  return (
    <Stack gap="sm">
      {exchangesOf(entries).map((ex) => (
        <Stack key={ex.askId} gap={4}>
          {ex.question && (
            // The main transcript's user row: a right-aligned bubble with the author's avatar beside it.
            <Box style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, alignItems: 'flex-end', width: '100%' }}>
              <Paper
                bg="var(--mantine-color-default-hover)"
                radius="md"
                px="sm"
                py={6}
                style={{ maxWidth: '85%', minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {ex.question.quote && (
                  <Text
                    size="10px"
                    c="dimmed"
                    lineClamp={2}
                    pl={6}
                    mb={2}
                    style={{ borderLeft: '2px solid var(--mantine-color-default-border)' }}
                  >
                    “{ex.question.quote}”
                  </Text>
                )}
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  {ex.question.text}
                </Text>
              </Paper>
              <PromptAuthor actor={ex.question.actor} ts={ex.question.at} />
            </Box>
          )}
          {ex.reply?.role === 'answer' && (
            <Box px={4} fz="sm">
              {ex.reply.planEdited && (
                <Badge size="xs" variant="light" color="gray" mb={4}>
                  Plan updated
                </Badge>
              )}
              <Markdown text={ex.reply.text} />
            </Box>
          )}
          {ex.reply?.role === 'error' && (
            <Text size="xs" c="red" px={4}>
              {ex.reply.text}
            </Text>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
