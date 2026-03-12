/**
 * `agent-title ingest` — the main entry point for agent events.
 *
 * This command is designed to be called from agent hook commands.
 * It reads a JSON payload, parses it through the correct adapter,
 * merges it into the session state, and updates the terminal tab title.
 *
 * The full pipeline:
 *   1. Read payload (stdin or --payload flag)
 *   2. Parse through source-specific adapter
 *   3. Load persisted state from ~/.cache/agent-title/state.json
 *   4. Merge into session state (preserving firstUserText)
 *   5. Generate title string
 *   6. Write OSC escape sequence to the resolved terminal TTY
 *   7. Save updated state
 *
 * How it handles resume / thread switching:
 *   When a user resumes an existing session, the session_id is the same.
 *   The merge logic preserves `firstUserText` from the original session,
 *   so the tab title remains stable (e.g. "Claude: implement oauth callback fix").
 *   When the user switches to a *different* session, the session_id changes,
 *   and the title updates to that session's first prompt.
 *
 * Usage from Claude Code hook:
 *   # The hook pipes JSON to stdin automatically
 *   agent-title ingest --source claude
 *
 * Usage from Codex SessionStart hook:
 *   # Codex pipes the SessionStart JSON payload to stdin
 *   agent-title ingest --source codex
 *
 * Usage from Codex notify:
 *   # Codex appends the JSON payload as a positional argument
 *   agent-title ingest --source codex '{"thread-id":"...","input-messages":["..."]}'
 *
 * Usage from a wrapper script:
 *   agent-title ingest --source codex --payload '{"thread_id":"...","prompt":"..."}'
 */

import type { AgentSource } from "../core/types.ts";
import { VALID_SOURCES } from "../core/types.ts";
import { loadState, saveState } from "../core/store.ts";
import { normalizeAndMerge } from "../core/normalize.ts";
import { hasCodexTerminalAncestor, writeTitle, writeTitleDeferred } from "../core/osc.ts";
import { parsePayload } from "../adapters/index.ts";
import { resolveCodexFromRollout } from "../core/codex-artifacts.ts";

interface IngestArgs {
  source: string;
  payload?: string;
}

function isCursorHookPayload(rawPayload: unknown): boolean {
  if (!rawPayload || typeof rawPayload !== "object") {
    return false;
  }

  const payload = rawPayload as Record<string, unknown>;
  return (
    payload["hook_event_name"] === "beforeSubmitPrompt" ||
    "conversation_id" in payload ||
    "workspace_roots" in payload
  );
}

function isCodexSessionStartPayload(rawPayload: unknown): rawPayload is Record<string, unknown> {
  if (!rawPayload || typeof rawPayload !== "object") {
    return false;
  }

  return (rawPayload as Record<string, unknown>)["hook_event_name"] === "SessionStart";
}

function applyCodexSessionStartFallbackTitle(
  result: ReturnType<typeof parsePayload>,
  isSessionStart: boolean,
): ReturnType<typeof parsePayload> {
  if (!isSessionStart) {
    return result;
  }

  if (result.firstUserText || result.latestUserText) {
    return result;
  }

  return {
    ...result,
    titleHint: "new thread",
  };
}

export function parseIngestArgs(argv: string[]): IngestArgs {
  let source = "";
  let payload: string | undefined;
  let positionalPayload: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--source" && argv[i + 1]) {
      source = argv[++i]!;
    } else if (arg.startsWith("--source=")) {
      source = arg.slice("--source=".length);
    } else if (arg === "--payload" && argv[i + 1]) {
      payload = argv[++i]!;
    } else if (arg.startsWith("--payload=")) {
      payload = arg.slice("--payload=".length);
    } else if (!arg.startsWith("--") && positionalPayload === undefined) {
      positionalPayload = arg;
    }
  }

  if (!source) {
    throw new Error("--source is required (claude | codex | cursor)");
  }
  if (!VALID_SOURCES.has(source)) {
    throw new Error(`Invalid source: ${source}. Must be one of: claude, codex, cursor`);
  }

  return { source, payload: payload ?? positionalPayload };
}

/** Read JSON payload from --payload flag or stdin. */
async function readPayload(args: IngestArgs): Promise<unknown> {
  let raw: string;

  if (args.payload) {
    raw = args.payload;
  } else {
    raw = await Bun.stdin.text();
  }

  if (!raw.trim()) {
    throw new Error("Empty payload. Provide JSON via stdin or --payload");
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON payload: ${raw.slice(0, 200)}`);
  }
}

export async function runIngest(argv: string[]): Promise<void> {
  const args = parseIngestArgs(argv);

  // Cursor waits on hook stdout before it proceeds, so respond immediately.
  // Codex SessionStart can treat stdout as extra context, so keep stdout clean
  // for non-Cursor sources.
  if (args.source === "cursor") {
    process.stdout.write("{}\n");
  }

  const rawPayload = await readPayload(args);

  // Guard 1: Cursor Third Party Hooks — Cursor fires Claude/Codex hooks
  // with its own payload (contains `hook_event_name`). Skip non-Cursor sources.
  if (args.source !== "cursor" && isCursorHookPayload(rawPayload)) {
    if (process.env["AGENT_TITLE_DEBUG"]) {
      console.error(`[agent-title] skipping: Cursor payload with --source ${args.source}`);
    }
    return;
  }

  // Cursor can still fire its own prompt hook inside a terminal whose active
  // command is interactive Codex. In that case, let Codex own the tab title.
  if (
    args.source === "cursor" &&
    process.env["AGENT_TITLE_DISABLE_CODEX_ANCESTOR_GUARD"] !== "1" &&
    hasCodexTerminalAncestor()
  ) {
    if (process.env["AGENT_TITLE_DEBUG"]) {
      console.error("[agent-title] skipping cursor title update inside Codex terminal");
    }
    return;
  }

  const isCodexSessionStart = args.source === "codex" && isCodexSessionStartPayload(rawPayload);
  let result = parsePayload(args.source as AgentSource, rawPayload);

  if (isCodexSessionStart) {
    const resolved = await resolveCodexFromRollout({
      sessionId: typeof rawPayload["session_id"] === "string" ? rawPayload["session_id"] : undefined,
      cwd: typeof rawPayload["cwd"] === "string" ? rawPayload["cwd"] : undefined,
      transcriptPath:
        typeof rawPayload["transcript_path"] === "string" ? rawPayload["transcript_path"] : undefined,
    });
    if (resolved) {
      result = resolved;
    }
  }

  result = applyCodexSessionStartFallbackTitle(result, isCodexSessionStart);

  const state = await loadState();
  const { state: newState, session } = normalizeAndMerge(state, result);

  if (session.title) {
    const ok =
      args.source === "cursor"
        ? writeTitleDeferred(session.title)
        : writeTitle(session.title);

    if (process.env["AGENT_TITLE_DEBUG"]) {
      const mode = args.source === "cursor" ? "deferred" : "immediate";
      if (ok) {
        console.error(`[agent-title] title set (${mode}): ${session.title}`);
      } else {
        console.error(`[agent-title] failed to write title to terminal`);
      }
    }
  }

  await saveState(newState);
}
