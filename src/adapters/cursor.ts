/**
 * Cursor adapter — handles the real `beforeSubmitPrompt` hook payload.
 *
 * Cursor hooks pipe JSON to stdin with this shape:
 *   {
 *     "conversation_id": "uuid",
 *     "generation_id": "uuid",
 *     "prompt": "user text",
 *     "workspace_roots": ["/path"],
 *     "hook_event_name": "beforeSubmitPrompt",
 *     ...
 *   }
 *
 * For backward compatibility, the legacy field names (session_id, cwd, etc.)
 * are still accepted as fallbacks.
 */

import type { AdapterResult } from "../core/types.ts";

interface CursorPayload {
  // Native Cursor hook fields
  conversation_id?: string;
  generation_id?: string;
  workspace_roots?: string[];
  hook_event_name?: string;

  // Legacy / manual fallback fields
  session_id?: string;
  sessionId?: string;
  id?: string;

  cwd?: string;
  workspace?: string;

  prompt?: string;
  query?: string;
  user_message?: string;

  response?: string;
  assistant_message?: string;
}

function extractSessionId(data: CursorPayload): string {
  const id =
    data.conversation_id ??
    data.session_id ??
    data.sessionId ??
    data.id;
  if (!id) throw new Error("Cursor payload missing session identifier (conversation_id or session_id)");
  return id;
}

function extractCwd(data: CursorPayload): string | undefined {
  if (data.cwd) return data.cwd;
  if (data.workspace) return data.workspace;
  if (data.workspace_roots?.length) return data.workspace_roots[0];
  return undefined;
}

/**
 * Parse a Cursor hook payload.
 *
 * @throws if no session identifier is found
 */
export function parseCursor(raw: unknown): AdapterResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Cursor payload must be a JSON object");
  }

  const data = raw as CursorPayload;
  const sessionId = extractSessionId(data);
  const userText = data.prompt ?? data.query ?? data.user_message;
  const assistantText = data.response ?? data.assistant_message;

  return {
    source: "cursor",
    sessionId,
    cwd: extractCwd(data),
    latestUserText: userText,
    firstUserText: userText,
    latestAssistantText: assistantText,
  };
}
