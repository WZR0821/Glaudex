function nonNegativeFiniteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function parseCodexRolloutLines(raw, state = {}) {
  const entries = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const isTokenCount = line.includes('"token_count"');
    const isTurnContext = line.includes('"turn_context"');
    const isSessionMeta = line.includes('"session_meta"');
    const isInterAgentBoundary = line.includes('"inter_agent_communication_metadata"');
    if (!isTokenCount && !isTurnContext && !isSessionMeta && !isInterAgentBoundary) continue;

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }

    if (record?.type === 'session_meta') {
      // Subagent rollouts begin with a replay of their parent thread. Only the first
      // session_meta describes this file; later session_meta records belong to the replay.
      if (!state.hasSessionMeta) {
        state.hasSessionMeta = true;
        state.chatWork = record.payload?.originator === 'codex_work_desktop';
        state.isSubagentSession = Boolean(record.payload?.source?.subagent);
        state.createdAt = Date.parse(record.payload?.timestamp || record.timestamp);
        state.isReplayingParentHistory = false;
        // session_id 在 subagent rollout 里指向父线程，所以按它计数时子代理会并入发起它的
        // 会话，而不是各自算一个——和 Claude 侧 record.sessionId 的口径一致。
        state.sessionId = String(
          record.payload?.session_id
          || record.payload?.parent_thread_id
          || record.payload?.id
          || ''
        ).trim() || null;
        state.cwd = typeof record.payload?.cwd === 'string' && record.payload.cwd ? record.payload.cwd : null;
      } else if (state.isSubagentSession && !state.ownTurn) {
        state.isReplayingParentHistory = true;
        state.parentMeta = true;
      }
      continue;
    }

    if (state.isSubagentSession && Date.parse(record.timestamp) < state.createdAt) {
      state.isReplayingParentHistory = true;
      continue;
    }

    if (record?.type === 'inter_agent_communication_metadata') {
      if (state.isSubagentSession) {
        state.isReplayingParentHistory = false;
        state.ownTurn = true;
      }
      continue;
    }

    if (record?.type === 'turn_context') {
      if (state.isSubagentSession && (!state.parentMeta || record.payload?.turn_id && Date.parse(record.timestamp) >= state.createdAt)) {
        state.isReplayingParentHistory = false;
        state.ownTurn = true;
      }
      const model = String(record.payload?.model || '').trim();
      if (model) state.model = model;
      if (!state.isReplayingParentHistory && typeof record.payload?.cwd === 'string' && record.payload.cwd) {
        state.cwd = record.payload.cwd;
      }
      continue;
    }

    if (record?.type !== 'event_msg' || record.payload?.type !== 'token_count') continue;
    if (state.isReplayingParentHistory) continue;

    const usage = record.payload?.info?.last_token_usage;
    if (!usage) continue;
    const ts = Date.parse(record.timestamp);
    if (Number.isNaN(ts)) continue;
    const input = nonNegativeFiniteNumber(usage.input_tokens);
    const cached = Math.min(nonNegativeFiniteNumber(usage.cached_input_tokens), input);
    const output = nonNegativeFiniteNumber(usage.output_tokens);
    const tokens = input + output;
    if (tokens <= 0) continue;
    // Quota/status updates can repeat last_token_usage without another model call.
    // Only deduplicate when cumulative totals establish the same snapshot; equal
    // request sizes alone are not an identity (two real calls can have equal sizes).
    const total = record.payload.info.total_token_usage;
    if (total && Number.isFinite(total.input_tokens) && Number.isFinite(total.output_tokens)) {
      const snapshot = JSON.stringify([
        total.input_tokens, total.cached_input_tokens, total.output_tokens,
        total.reasoning_output_tokens, total.total_tokens
      ]);
      if (snapshot === state.lastUsageSnapshot) continue;
      state.lastUsageSnapshot = snapshot;
    } else {
      delete state.lastUsageSnapshot;
    }
    entries.push({
      ts,
      tokens,
      inputTokens: input,
      cachedInputTokens: cached,
      // Codex 的 cached_input 是 input 的子集，读写口径要把缓存部分剔掉。
      ioTokens: (input - cached) + output,
      // 按 GPT-5.5/5.6 牌价比例加权（$5 输入 / $30 输出）：未缓存输入 1、缓存输入 0.1、输出 6。
      weighted: (input - cached) + cached * 0.1 + output * 6,
      baseInputTokens: input - cached,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      outputTokens: output,
      model: state.model || null,
      ...(state.chatWork ? { chatWork: true } : {}),
      sessionId: state.sessionId || null,
      cwd: state.cwd || null
    });
  }
  return entries;
}

// Most rollout bytes are tool output. Skip unrelated event types before
// converting large UTF-8 payloads to JS strings or splitting them into lines.
parseCodexRolloutLines.parseBytes = function parseBytes(bytes, state) {
  const entries = [];
  let start = 0;
  while (start < bytes.length) {
    const newline = bytes.indexOf(10, start);
    const end = newline === -1 ? bytes.length : newline;
    const prefix = bytes.toString('latin1', start, Math.min(end, start + 320));
    const type = /"type"\s*:\s*"([^"]+)"/.exec(prefix)?.[1];
    if (!type || ['turn_context', 'session_meta', 'inter_agent_communication_metadata'].includes(type)
      || (type === 'event_msg' && (prefix.includes('"token_count"') || bytes.subarray(start, end).includes('"token_count"')))) {
      for (const entry of parseCodexRolloutLines(bytes.toString('utf8', start, end), state)) entries.push(entry);
    }
    start = end + 1;
  }
  return entries;
};

module.exports = { parseCodexRolloutLines };
