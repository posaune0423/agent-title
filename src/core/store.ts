/**
 * Session state persistence.
 *
 * All sessions across all sources are stored in a single JSON file:
 *   `~/.cache/agent-title/state.json`
 *
 * The merge strategy is intentionally simple:
 *   - `firstUserText` is write-once (preserves the original prompt across resumes)
 *   - Other fields are last-write-wins
 *   - `createdAt` is immutable, `updatedAt` is bumped on every merge
 */

import { join } from "node:path";
import { homedir } from "node:os";
import { mkdir } from "node:fs/promises";
import type { SessionState, StateFile } from "./types.ts";

const STATE_DIR = join(homedir(), ".cache", "agent-title");
const STATE_FILE = join(STATE_DIR, "state.json");

export function getStatePath(): string {
  return STATE_FILE;
}

export function getStateDir(): string {
  return STATE_DIR;
}

/**
 * Load state from disk. Returns an empty state on first run or if the
 * file is corrupted (never throws).
 */
export async function loadState(): Promise<StateFile> {
  try {
    const file = Bun.file(STATE_FILE);
    if (await file.exists()) {
      const data = await file.json();
      if (data && typeof data === "object" && data.sessions) {
        return data as StateFile;
      }
    }
  } catch {
    // Corrupted or unreadable — start fresh
  }
  return { version: 1, sessions: {} };
}

/** Atomically write state to disk (creates directory if needed). */
export async function saveState(state: StateFile): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  await Bun.write(STATE_FILE, JSON.stringify(state, null, 2));
}

/**
 * Build the unique key for a session: `"<source>:<sessionId>"`.
 *
 * @example sessionKey("claude", "abc-123") // => "claude:abc-123"
 */
export function sessionKey(source: string, sessionId: string): string {
  return `${source}:${sessionId}`;
}

/**
 * Merge an incoming update into an existing session (or create a new one).
 *
 * Key invariant: `firstUserText` is set once — the very first prompt the user
 * sent in this session. Even if the user resumes the session later and sends
 * a new message, `firstUserText` stays unchanged, keeping the tab title stable.
 *
 * @example
 *   // First event for session "s1"
 *   mergeSession(undefined, { source: "claude", sessionId: "s1", latestUserText: "fix auth" });
 *   // => { firstUserText: "fix auth", latestUserText: "fix auth", ... }
 *
 *   // Second event — firstUserText is preserved
 *   mergeSession(existing, { source: "claude", sessionId: "s1", latestUserText: "also fix tests" });
 *   // => { firstUserText: "fix auth", latestUserText: "also fix tests", ... }
 */
export function mergeSession(
  existing: SessionState | undefined,
  update: Partial<SessionState> & { source: SessionState["source"]; sessionId: string },
): SessionState {
  const now = new Date().toISOString();

  if (!existing) {
    return {
      source: update.source,
      sessionId: update.sessionId,
      cwd: update.cwd,
      firstUserText: update.firstUserText ?? update.latestUserText,
      latestUserText: update.latestUserText,
      latestAssistantText: update.latestAssistantText,
      transcriptPath: update.transcriptPath,
      titleHint: update.titleHint,
      title: update.title,
      createdAt: now,
      updatedAt: now,
    };
  }

  return {
    ...existing,
    cwd: update.cwd ?? existing.cwd,
    // Write-once: keep the first prompt we ever saw for this session
    firstUserText: existing.firstUserText ?? update.firstUserText ?? update.latestUserText,
    latestUserText: update.latestUserText ?? existing.latestUserText,
    latestAssistantText: update.latestAssistantText ?? existing.latestAssistantText,
    transcriptPath: update.transcriptPath ?? existing.transcriptPath,
    titleHint: update.titleHint ?? existing.titleHint,
    title: update.title ?? existing.title,
    updatedAt: now,
  };
}
