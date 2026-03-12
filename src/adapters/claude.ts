/**
 * Claude Code adapter.
 *
 * Claude Code fires hook commands on specific events and pipes a JSON
 * payload to the command's stdin. This adapter extracts session identity
 * and prompt text from that payload.
 *
 * Supported hook events:
 *   - UserPromptSubmit — user sent a message  → updates firstUserText / latestUserText
 *   - Stop             — assistant finished   → updates latestAssistantText
 *
 * Setup (add to ~/.claude/settings.json):
 *   {
 *     "hooks": {
 *       "UserPromptSubmit": [{
 *         "type": "command",
 *         "command": "agent-title ingest --source claude"
 *       }],
 *       "Stop": [{
 *         "type": "command",
 *         "command": "agent-title ingest --source claude"
 *       }]
 *     }
 *   }
 *
 * The payload format varies slightly between Claude Code versions,
 * so we accept multiple field name variants for robustness.
 */

import type { AdapterResult } from "../core/types.ts";

interface ClaudePayload {
  // Session identity (required — one of these must be present)
  session_id?: string;
  sessionId?: string;

  // Working directory
  cwd?: string;

  // Transcript file path
  transcript_path?: string;
  transcriptPath?: string;

  // Hook event type
  event?: string;
  hook_event_name?: string;

  // User prompt — may be a plain string or a message object
  prompt?: string;
  user_message?: string;
  userMessage?: string;
  message?: string | { role?: string; content?: string | unknown[]; text?: string };

  // Assistant response
  last_assistant_message?: string;
  lastAssistantMessage?: string;
  assistant_message?: string;
  stop_reason?: string;
}

function extractSessionId(data: ClaudePayload): string {
  const id = data.session_id ?? data.sessionId;
  if (!id) throw new Error("Claude payload missing session_id");
  return id;
}

function extractEvent(data: ClaudePayload): string | undefined {
  return data.event ?? data.hook_event_name;
}

/**
 * Extract the user's prompt text from various possible field shapes.
 *
 * Claude Code may send the prompt as:
 *   - `"prompt": "text"`
 *   - `"user_message": "text"`
 *   - `"message": "text"`
 *   - `"message": { "content": "text" }`
 *   - `"message": { "content": [{ "type": "text", "text": "..." }] }`
 */
function extractUserText(data: ClaudePayload): string | undefined {
  // Direct string fields
  const direct = data.prompt ?? data.user_message ?? data.userMessage;
  if (direct) return direct;

  // Message field — could be string or object
  if (typeof data.message === "string") return data.message;
  if (data.message && typeof data.message === "object") {
    const msg = data.message;
    if (typeof msg.content === "string") return msg.content;
    if (typeof msg.text === "string") return msg.text;

    // content: [{ type: "text", text: "..." }]
    if (Array.isArray(msg.content)) {
      const textBlock = msg.content.find(
        (b: unknown) => typeof b === "object" && b !== null && (b as Record<string, unknown>).type === "text",
      ) as Record<string, unknown> | undefined;
      if (textBlock && typeof textBlock.text === "string") return textBlock.text;
    }
  }

  return undefined;
}

function extractAssistantText(data: ClaudePayload): string | undefined {
  return data.last_assistant_message ?? data.lastAssistantMessage ?? data.assistant_message;
}

/**
 * Parse a Claude Code hook payload into a normalised AdapterResult.
 *
 * @throws if `session_id` is missing or the input is not an object
 *
 * @example
 *   // UserPromptSubmit event
 *   parseClaude({
 *     session_id: "abc-123",
 *     cwd: "/project",
 *     event: "UserPromptSubmit",
 *     prompt: "implement oauth callback fix"
 *   });
 *   // => { source: "claude", sessionId: "abc-123", latestUserText: "implement oauth callback fix", ... }
 */
export function parseClaude(raw: unknown): AdapterResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Claude payload must be a JSON object");
  }

  const data = raw as ClaudePayload;
  const sessionId = extractSessionId(data);
  const event = extractEvent(data);

  const result: AdapterResult = {
    source: "claude",
    sessionId,
    cwd: data.cwd,
    transcriptPath: data.transcript_path ?? data.transcriptPath,
  };

  const userText = extractUserText(data);
  if (userText) {
    result.latestUserText = userText;
    // On UserPromptSubmit (or if event type is unknown), also offer it as firstUserText.
    // The store's merge logic ensures firstUserText is only set once.
    if (!event || event === "UserPromptSubmit") {
      result.firstUserText = userText;
    }
  }

  const assistantText = extractAssistantText(data);
  if (assistantText) {
    result.latestAssistantText = assistantText;
  }

  return result;
}
