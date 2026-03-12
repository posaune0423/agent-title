/**
 * Codex CLI adapter.
 *
 * Codex CLI may deliver event data via:
 *   - `--payload` flag (JSON string)
 *   - stdin pipe (JSON)
 *
 * Field names may be snake_case, kebab-case, or camelCase depending on
 * the Codex version, so we accept all three. Current local Codex artifacts
 * also use `session_id` and `text`, so those variants are accepted too.
 *
 * Usage example:
 *   agent-title ingest --source codex \
 *     --payload '{"session_id":"s-1","cwd":"/work","text":"backtest pnl"}'
 */

import type { AdapterResult } from "../core/types.ts";
import { basename } from "node:path";

interface CodexPayload {
  // Session identity (required — one variant must be present)
  thread_id?: string;
  "thread-id"?: string;
  threadId?: string;
  session_id?: string;
  "session-id"?: string;
  sessionId?: string;

  cwd?: string;
  transcript_path?: string;
  "transcript-path"?: string;
  transcriptPath?: string;

  // Message history — array of strings or message objects
  input_messages?: unknown[];
  "input-messages"?: unknown[];
  inputMessages?: unknown[];

  // Latest assistant response
  last_assistant_message?: string;
  "last-assistant-message"?: string;
  lastAssistantMessage?: string;

  // Direct prompt field (simpler payloads)
  prompt?: string;
  text?: string;
}

function extractTranscriptPath(data: CodexPayload): string | undefined {
  return data.transcript_path ?? data["transcript-path"] ?? data.transcriptPath;
}

function deriveTitleHint(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const name = basename(cwd);
  return name && name !== "/" ? name : undefined;
}

function extractThreadId(data: CodexPayload): string {
  const id =
    data.thread_id ??
    data["thread-id"] ??
    data.threadId ??
    data.session_id ??
    data["session-id"] ??
    data.sessionId;
  if (!id) throw new Error("Codex payload missing thread_id/session_id");
  return id;
}

/**
 * Extract the first user message from `input_messages` or fall back to `prompt`.
 *
 * Handles:
 *   - `["plain string"]`
 *   - `[{ content: "..." }]`
 *   - `[{ text: "..." }]`
 */
function extractFirstMessage(data: CodexPayload): string | undefined {
  const msgs = data.input_messages ?? data["input-messages"] ?? data.inputMessages;
  if (!Array.isArray(msgs) || msgs.length === 0) return data.prompt ?? data.text;

  const first = msgs[0];
  if (typeof first === "string") return first;
  if (first && typeof first === "object") {
    const msg = first as Record<string, unknown>;
    if (typeof msg["content"] === "string") return msg["content"];
    if (typeof msg["text"] === "string") return msg["text"];
  }
  return data.prompt ?? data.text;
}

function extractAssistantText(data: CodexPayload): string | undefined {
  return (
    data.last_assistant_message ??
    data["last-assistant-message"] ??
    data.lastAssistantMessage
  );
}

/**
 * Parse a Codex CLI payload.
 *
 * @throws if `thread_id` is missing or the input is not an object
 */
export function parseCodex(raw: unknown): AdapterResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Codex payload must be a JSON object");
  }

  const data = raw as CodexPayload;
  const sessionId = extractThreadId(data);
  const userText = extractFirstMessage(data);
  const assistantText = extractAssistantText(data);
  const transcriptPath = extractTranscriptPath(data);
  const titleHint = deriveTitleHint(data.cwd);

  return {
    source: "codex",
    sessionId,
    cwd: data.cwd,
    transcriptPath,
    titleHint,
    latestUserText: userText,
    firstUserText: userText,
    latestAssistantText: assistantText,
  };
}
