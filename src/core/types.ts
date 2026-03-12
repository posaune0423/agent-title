/**
 * Shared type definitions for agent-title.
 *
 * The central concept is a **SessionState** — one per agent session (Claude thread,
 * Codex thread, Cursor session). Each adapter normalises its source-specific payload
 * into an **AdapterResult**, which is then merged into the session state.
 */

/** Supported coding agent sources. */
export type AgentSource = "claude" | "codex" | "cursor";

export const VALID_SOURCES: ReadonlySet<string> = new Set<AgentSource>([
  "claude",
  "codex",
  "cursor",
]);


/**
 * Persistent per-session state stored in `~/.cache/agent-title/state.json`.
 *
 * Key design choice: `firstUserText` is written once (the very first prompt)
 * and never overwritten. This gives each tab a stable, recognisable title
 * even as the conversation evolves.
 */
export interface SessionState {
  source: AgentSource;
  sessionId: string;
  cwd?: string;

  /** The very first user prompt — set once, never overwritten. */
  firstUserText?: string;
  /** The most recent user prompt. */
  latestUserText?: string;
  /** The most recent assistant response (summary / first line). */
  latestAssistantText?: string;
  /** Path to the transcript file (Claude Code specific). */
  transcriptPath?: string;
  /** Stable fallback label when no user prompt is available yet. */
  titleHint?: string;

  /** Generated display title (e.g. "Claude: implement oauth callback"). */
  title?: string;

  createdAt: string;
  updatedAt: string;
}

/**
 * What an adapter returns after parsing a source-specific payload.
 * All fields except `source` and `sessionId` are optional —
 * not every event carries every field.
 */
export interface AdapterResult {
  source: AgentSource;
  sessionId: string;
  cwd?: string;
  firstUserText?: string;
  latestUserText?: string;
  latestAssistantText?: string;
  transcriptPath?: string;
  titleHint?: string;
}

/** The on-disk state file format. */
export interface StateFile {
  version: number;
  /** Keyed by `"<source>:<sessionId>"`. */
  sessions: Record<string, SessionState>;
}

/** Options for title string generation. */
export interface TitleConfig {
  /** Max characters for the final title (prefix + body). */
  maxLength: number;
  /** Whether to prepend "Claude: " / "Codex: " etc. */
  prefixEnabled: boolean;
}

export const DEFAULT_TITLE_CONFIG: TitleConfig = {
  maxLength: 16,
  prefixEnabled: true,
};

/** Human-readable prefix per agent source. */
export const SOURCE_PREFIXES: Record<AgentSource, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
};
