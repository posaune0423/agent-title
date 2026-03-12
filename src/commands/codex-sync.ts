import { loadState, saveState } from "../core/store.ts";
import { normalizeAndMerge } from "../core/normalize.ts";
import { writeTitle } from "../core/osc.ts";
import { resolveCodexSyncResult } from "../core/codex-artifacts.ts";

export async function runCodexSync(): Promise<void> {
  const result = await resolveCodexSyncResult({
    sessionId: process.env["CODEX_THREAD_ID"],
    cwd: process.cwd(),
  });

  if (!result) {
    throw new Error("No Codex history or rollout data found under ~/.codex");
  }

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
