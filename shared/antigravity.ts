/** ACP text arrives incrementally. The final assistant record is durable. */
export function agyTextDelta(text: string) {
  return {
    type: 'stream_event',
    parent_tool_use_id: null,
    _engine: 'antigravity',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  };
}

export function agyUsage(usage?: { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number }) {
  const cached = usage?.cachedReadTokens ?? 0;
  return {
    input_tokens: Math.max(0, (usage?.inputTokens ?? 0) - cached),
    output_tokens: usage?.outputTokens ?? 0,
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: 0,
  };
}

/** Persist a tool's public title and result without recording ACP metadata. */
export function agyToolEvent(
  update: { sessionUpdate: string; toolCallId: string; title?: string; status?: string },
  model: string,
  uuid: string
) {
  const id = 'agy_' + update.toolCallId;
  const envelope = { uuid, parent_tool_use_id: null, _engine: 'antigravity' };
  if (update.sessionUpdate === 'tool_call') {
    return {
      ...envelope,
      type: 'assistant',
      message: {
        id: uuid,
        type: 'message',
        role: 'assistant',
        model,
        content: [{ type: 'tool_use', id, name: 'AntigravityTool', input: { action: update.title } }],
      },
    };
  }
  if (update.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(update.status ?? '')) {
    return {
      ...envelope,
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            content: update.status,
            is_error: update.status === 'failed',
          },
        ],
      },
    };
  }
}
