/**
 * `agent-title codex-sync` — sync the current title from local Codex history.
 *
 * Codex does not currently expose a prompt-submit hook like Claude Code.
 * As a fallback, this command reads `~/.codex/history.jsonl`.
 *
 * When invoked from Codex `notify`, it scopes the lookup to the triggering
 * `CODEX_THREAD_ID` so concurrent Codex sessions in other projects do not
 * overwrite the visible title.
 */

import { join } from "node:path";
import { homedir } from "node:os";
import { loadState, saveState } from "../core/store.ts";
import { normalizeAndMerge } from "../core/normalize.ts";
import { writeTitle } from "../core/osc.ts";
import { parseCodex } from "../adapters/codex.ts";

function getCodexHistoryPath(): string {
  return join(homedir(), ".codex", "history.jsonl");
}

interface CodexHistoryEntry {
  session_id?: string;
  thread_id?: string;
}

function parseHistoryEntries(raw: string): unknown[] {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error("Codex history is empty");
  }

  return lines.map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error("Codex history entry is not valid JSON");
    }
  });
}

function getHistoryEntrySessionId(entry: unknown): string | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const data = entry as CodexHistoryEntry;
  return data.session_id ?? data.thread_id;
}

function selectHistoryEntry(entries: unknown[], sessionId?: string): unknown {
  if (!sessionId) {
    return entries.at(-1)!;
  }

  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!;
    if (getHistoryEntrySessionId(entry) === sessionId) {
      return entry;
    }
  }

  throw new Error(`No Codex history entry found for CODEX_THREAD_ID=${sessionId}`);
}

export async function runCodexSync(): Promise<void> {
  const historyFile = Bun.file(getCodexHistoryPath());
  if (!(await historyFile.exists())) {
    throw new Error("Codex history file not found at ~/.codex/history.jsonl");
  }

  const rawHistory = await historyFile.text();
  const entries = parseHistoryEntries(rawHistory);
  const latestEntry = selectHistoryEntry(entries, process.env["CODEX_THREAD_ID"]);
  const result = parseCodex(latestEntry);

  const state = await loadState();
  const { state: newState, session } = normalizeAndMerge(state, result);

  if (session.title) {
    const ok = writeTitle(session.title);
    if (process.env["AGENT_TITLE_DEBUG"]) {
      if (ok) {
        console.error(`[agent-title] title set (codex-sync): ${session.title}`);
      } else {
        console.error("[agent-title] failed to write title to terminal");
      }
    }
  }

  await saveState(newState);
}
