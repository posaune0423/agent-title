/**
 * Title string generation — pure functions, no side effects.
 *
 * The generated title looks like:
 *   "Claude: implement oauth callback fix"
 *   "Codex: backtest pnl drift investigation"
 *
 * Priority for the body text:
 *   1. firstUserText  — the original prompt (stable across resumes)
 *   2. latestUserText  — fallback if firstUserText is missing
 *   3. sessionId       — last resort
 *
 * The title is sanitised (no control chars, collapsed whitespace)
 * and truncated to fit within `maxLength`.
 */

import type { SessionState, TitleConfig, AgentSource } from "./types.ts";
import { DEFAULT_TITLE_CONFIG, SOURCE_PREFIXES } from "./types.ts";

/**
 * Remove control characters, collapse whitespace, trim.
 *
 * @example sanitize("fix\nbug\tin  prod") // => "fix bug in prod"
 */
export function sanitize(text: string): string {
  return text
    .replace(/[\r\n\t]/g, " ")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Truncate text to maxLength, appending "…" if needed.
 *
 * @example truncate("hello world", 6) // => "hello…"
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 1) + "…";
}

/** Build the source prefix string, e.g. "Claude: " */
export function buildPrefix(source: AgentSource): string {
  return `${SOURCE_PREFIXES[source]}: `;
}

/**
 * Generate a display title for a session.
 *
 * @example
 *   generateTitle({ source: "claude", firstUserText: "fix auth", ... })
 *   // => "Claude: fix auth"
 *
 *   // On resume — firstUserText stays from the original session:
 *   generateTitle({ source: "claude", firstUserText: "fix auth", latestUserText: "also fix tests", ... })
 *   // => "Claude: fix auth"  (stable title)
 */
export function generateTitle(
  session: SessionState,
  config: TitleConfig = DEFAULT_TITLE_CONFIG,
): string {
  const prefix = config.prefixEnabled ? buildPrefix(session.source) : "";
  const body =
    session.firstUserText ??
    session.latestUserText ??
    session.titleHint ??
    session.sessionId;
  const sanitized = sanitize(body);
  if (session.source === "codex" && sanitized === "new thread") {
    return prefix + sanitized;
  }
  const maxBody = Math.max(config.maxLength - prefix.length, 1);
  return prefix + truncate(sanitized, maxBody);
}
