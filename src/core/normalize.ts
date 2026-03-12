/**
 * Normalisation layer — bridges adapters and the store.
 *
 * Takes an AdapterResult (source-specific fields already extracted)
 * and merges it into the global state, then generates a fresh title.
 *
 * Flow:
 *   adapter.parse(raw) → AdapterResult
 *   normalizeAndMerge(state, result) → { state, session }
 *                                         ↑ title is set here
 */

import type { AdapterResult, SessionState, StateFile } from "./types.ts";
import { sessionKey, mergeSession } from "./store.ts";
import { generateTitle } from "./title.ts";

/**
 * Merge an adapter result into the state and regenerate the title.
 *
 * This is the single integration point between "what the adapter parsed"
 * and "what gets persisted + displayed".
 *
 * @returns The updated state file and the affected session.
 */
export function normalizeAndMerge(
  state: StateFile,
  result: AdapterResult,
): { state: StateFile; session: SessionState } {
  const key = sessionKey(result.source, result.sessionId);
  const existing = state.sessions[key];
  const merged = mergeSession(existing, result);
  merged.title = generateTitle(merged);

  return {
    state: {
      ...state,
      sessions: {
        ...state.sessions,
        [key]: merged,
      },
    },
    session: merged,
  };
}
