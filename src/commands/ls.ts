/**
 * `agent-title ls` — list tracked sessions.
 *
 * Reads the persisted state and displays sessions sorted by most recently updated.
 * Supports filtering by source and JSON output for scripting / piping to fzf.
 *
 * @example
 *   agent-title ls                      # all sessions, plain text
 *   agent-title ls --source claude      # only Claude sessions
 *   agent-title ls --json               # JSON output (pipe to jq, fzf, etc.)
 *   agent-title ls --json | jq '.[0]'   # most recent session
 */

import { loadState } from "../core/store.ts";
import type { SessionState } from "../core/types.ts";

interface LsArgs {
  source?: string;
  json: boolean;
}

export function parseLsArgs(argv: string[]): LsArgs {
  let source: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--source" && argv[i + 1]) {
      source = argv[++i]!;
    } else if (arg.startsWith("--source=")) {
      source = arg.slice("--source=".length);
    } else if (arg === "--json") {
      json = true;
    }
  }

  return { source, json };
}

/** Format sessions as aligned plain text — grep / awk friendly. */
function formatPlain(sessions: SessionState[]): string {
  if (sessions.length === 0) return "No sessions found.";

  const lines: string[] = [];
  for (const s of sessions) {
    const age = timeAgo(s.updatedAt);
    const title = s.title ?? s.firstUserText ?? s.sessionId;
    const cwd = s.cwd ? ` (${s.cwd})` : "";
    lines.push(`${padRight(s.source, 7)} ${padRight(age, 12)} ${title}${cwd}`);
  }
  return lines.join("\n");
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str : str + " ".repeat(len - str.length);
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export async function runLs(argv: string[]): Promise<void> {
  const args = parseLsArgs(argv);
  const state = await loadState();

  let sessions = Object.values(state.sessions);

  if (args.source) {
    sessions = sessions.filter((s) => s.source === args.source);
  }

  // Most recently updated first
  sessions.sort((a, b) =>
    new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  if (args.json) {
    console.log(JSON.stringify(sessions, null, 2));
  } else {
    console.log(formatPlain(sessions));
  }
}
