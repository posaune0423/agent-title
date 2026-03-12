#!/usr/bin/env bun
/**
 * agent-title — dynamic terminal title updater for multi-agent coding sessions.
 *
 * When running Claude Code, Codex CLI, or Cursor in parallel VS Code terminals,
 * tab titles default to unhelpful names like "node" or "codex-aarch64-app".
 * This CLI watches agent events and sets meaningful titles (e.g. "Claude: implement oauth")
 * via OSC escape sequences, so you can tell your tabs apart at a glance.
 *
 * MVP flow (VS Code):
 *   1. Configure agent hook → `agent-title ingest --source claude`
 *   2. Set VS Code: `"terminal.integrated.tabs.title": "${sequence}"`
 *   3. Start a Claude session → tab title updates automatically
 *   4. Resume a session → title reflects the original prompt
 *   5. Switch to a different session → title updates to that session's prompt
 */

import { runIngest } from "./commands/ingest.ts";
import { runCodexSync } from "./commands/codex-sync.ts";
import { runLs } from "./commands/ls.ts";
import { runDoctor } from "./commands/doctor.ts";

const VERSION = "0.1.0";

const USAGE = `agent-title v${VERSION}
Dynamic terminal title updater for multi-agent coding sessions.

Usage:
  agent-title
  agent-title ingest --source <claude|codex|cursor> [--payload <json>]
  agent-title codex-sync
  agent-title ls [--source <name>] [--json]
  agent-title doctor
  agent-title debug --source <name>   (reads stdin, dumps parsed result)
  agent-title --help | --version

Commands:
  (no command)  Manually sync Codex title from local session data
  ingest   Receive agent event, update session state and terminal title
  codex-sync  Manually sync title from local Codex history / rollout JSONL
  ls       List tracked sessions across all sources
  doctor   Diagnose environment and show setup hints
  debug    Parse a payload without side effects (for troubleshooting)

Environment:
  AGENT_TITLE_TTY     Override TTY path for title output
  AGENT_TITLE_DEBUG   Enable debug logging to stderr
`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  if (command === "--help" || command === "-h") {
    console.log(USAGE);
    return;
  }

  if (!command) {
    await runCodexSync();
    return;
  }

  if (command === "--version" || command === "-v") {
    console.log(VERSION);
    return;
  }

  const subArgs = args.slice(1);

  try {
    switch (command) {
      case "ingest":
        await runIngest(subArgs);
        break;
      case "ls":
        await runLs(subArgs);
        break;
      case "codex-sync":
        await runCodexSync();
        break;
      case "doctor":
        await runDoctor();
        break;
      case "debug":
        await runDebug(subArgs);
        break;
      default:
        console.error(`Unknown command: ${command}\n`);
        console.log(USAGE);
        process.exit(1);
    }
  } catch (e) {
    if (process.env["AGENT_TITLE_DEBUG"]) {
      console.error(e);
    } else {
      console.error(`[agent-title] ${e instanceof Error ? e.message : String(e)}`);
    }
    process.exit(1);
  }
}

/**
 * `agent-title debug --source <name>`
 *
 * Reads stdin, runs it through the adapter, and dumps both the raw payload
 * and the parsed AdapterResult. Useful for inspecting what an agent actually sends.
 *
 * @example
 *   echo '{"session_id":"abc","prompt":"test"}' | agent-title debug --source claude
 */
async function runDebug(argv: string[]): Promise<void> {
  let source = "";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--source" && argv[i + 1]) {
      source = argv[++i]!;
    } else if (arg.startsWith("--source=")) {
      source = arg.slice("--source=".length);
    }
  }

  if (!source) {
    console.log("Usage: agent-title debug --source <claude|codex|cursor>");
    console.log("\nReads stdin JSON and dumps the parsed adapter result.");
    console.log("Useful for inspecting what an agent hook actually sends.\n");
    console.log("Example:");
    console.log('  echo \'{"session_id":"abc","prompt":"test"}\' | agent-title debug --source claude');
    return;
  }

  const { parsePayload } = await import("./adapters/index.ts");
  const { VALID_SOURCES } = await import("./core/types.ts");

  if (!VALID_SOURCES.has(source)) {
    throw new Error(`Invalid source: ${source}`);
  }

  const raw = await Bun.stdin.text();
  if (!raw.trim()) {
    throw new Error("No input on stdin. Pipe a JSON payload.");
  }

  const payload = JSON.parse(raw);
  console.log("Raw payload:");
  console.log(JSON.stringify(payload, null, 2));
  console.log();

  try {
    const result = parsePayload(source as any, payload);
    console.log("Parsed adapter result:");
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error("Adapter parse error:", e instanceof Error ? e.message : String(e));
  }
}

main();
