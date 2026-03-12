/**
 * `agent-title doctor` — environment diagnostics and setup guide.
 *
 * Checks:
 *   - Bun runtime version
 *   - State file path and existing session count
 *   - TTY detection (stdout, /dev/tty, AGENT_TITLE_TTY)
 *   - Title write test
 *   - Setup hints for each agent source and terminal emulator
 */

import { getStatePath, getStateDir, loadState } from "../core/store.ts";
import { isTTY, testTitleWrite, writeTitle } from "../core/osc.ts";

export async function runDoctor(): Promise<void> {
  console.log("agent-title doctor\n");

  // ── Runtime ──
  console.log("Runtime:");
  console.log(`  bun:     ${Bun.version}`);
  console.log(`  os:      ${process.platform} ${process.arch}`);
  console.log(`  shell:   ${process.env["SHELL"] ?? "unknown"}`);
  console.log(`  term:    ${process.env["TERM"] ?? "unknown"}`);
  console.log(`  program: ${process.env["TERM_PROGRAM"] ?? "unknown"}`);
  console.log();

  // ── State ──
  console.log("State:");
  console.log(`  dir:  ${getStateDir()}`);
  console.log(`  file: ${getStatePath()}`);
  try {
    const state = await loadState();
    const count = Object.keys(state.sessions).length;
    console.log(`  sessions: ${count}`);
  } catch (e) {
    console.log(`  error: ${e}`);
  }
  console.log();

  // ── TTY ──
  console.log("Terminal:");
  console.log(`  stdout.isTTY:    ${isTTY()}`);
  console.log(`  AGENT_TITLE_TTY: ${process.env["AGENT_TITLE_TTY"] ?? "(not set)"}`);

  const titleTest = testTitleWrite();
  console.log(`  title write:     ${titleTest.ok ? "ok" : "FAILED"} (via ${titleTest.method})`);
  if (titleTest.error) {
    console.log(`  error: ${titleTest.error}`);
  }

  // Restore the most recent session's real title after the diagnostic probe
  if (titleTest.ok) {
    try {
      const state = await loadState();
      const latest = Object.values(state.sessions)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (latest?.title) {
        writeTitle(latest.title);
        console.log(`  restored title:  ${latest.title}`);
      }
    } catch {
      // state unavailable — leave the test title as-is
    }
  }
  console.log();

  // ── Agent setup hints ──
  console.log("Claude Code setup:");
  console.log("  Add to ~/.claude/settings.json:");
  console.log('  {');
  console.log('    "hooks": {');
  console.log('      "UserPromptSubmit": [{');
  console.log('        "type": "command",');
  console.log('        "command": "agent-title ingest --source claude"');
  console.log('      }]');
  console.log('    }');
  console.log('  }');
  console.log();

  console.log("Codex CLI setup:");
  console.log("  Codex notify can call agent-title directly with the emitted JSON payload:");
  console.log('  notify = ["agent-title", "ingest", "--source", "codex"]');
  console.log("  This avoids the global-history race between concurrent Codex sessions.");
  console.log("  See the checked-in snippet at ./.codex/config.toml for the minimal setup.");
  console.log("  `agent-title codex-sync` remains available as a manual fallback:");
  console.log("  it uses `CODEX_THREAD_ID` when present, else falls back to the latest history entry.");
  console.log();

  console.log("Cursor setup:");
  console.log("  Add to .cursor/hooks.json in your project:");
  console.log('  {');
  console.log('    "version": 1,');
  console.log('    "hooks": {');
  console.log('      "beforeSubmitPrompt": [{');
  console.log('        "command": "agent-title ingest --source cursor"');
  console.log('      }]');
  console.log('    }');
  console.log('  }');
  console.log();

  // ── Terminal emulator hints ──
  console.log("VS Code terminal (MVP):");
  console.log("  Add to VS Code settings.json:");
  console.log('  { "terminal.integrated.tabs.title": "${sequence}" }');
  console.log("  This makes VS Code display the OSC title sequence in the tab.");
  console.log();

  console.log("Ghostty:");
  console.log("  Works out of the box — OSC 0/2 supported natively.");
}
