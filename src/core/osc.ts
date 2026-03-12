/**
 * OSC (Operating System Command) escape sequences for terminal title control.
 *
 * Terminals interpret OSC 0 / OSC 2 sequences to update their tab or window title.
 * This module handles writing those sequences to the correct output —
 * even when the process's stdout is piped (e.g. when running as a hook command).
 *
 * Resolution order:
 *   1. AGENT_TITLE_TTY env var → explicit TTY path (for advanced setups)
 *   2. stdout                  → if stdout is a TTY, write directly
 *   3. Parent process TTY      → via `ps -p <PPID> -o tty=` (hook commands)
 *
 * If none of the above yields a TTY, the write is skipped.
 * We intentionally do NOT fall back to /dev/tty because agents
 * embedded inside other editors (e.g. Codex inside Cursor) would
 * route their title writes to the wrong terminal.
 *
 * VS Code setup:
 *   Set `terminal.integrated.tabs.title` to `${sequence}` in settings.json
 *   so that VS Code picks up OSC title sequences.
 */

import { openSync, writeSync, closeSync } from "node:fs";
import { spawnSync, spawn } from "node:child_process";

/** OSC 0 — sets both icon name and window title. Most widely supported. */
export function oscSequence(title: string): string {
  return `\x1b]0;${title}\x07`;
}

/** OSC 2 — sets window title only. */
export function osc2Sequence(title: string): string {
  return `\x1b]2;${title}\x07`;
}

/**
 * Write a title to the terminal using OSC 0.
 *
 * Tries multiple strategies in order so that the sequence reaches the
 * actual terminal emulator even when this process is a hook child:
 *
 *   1. AGENT_TITLE_TTY — explicit override for edge cases
 *   2. stdout          — when running interactively
 *   3. Parent TTY      — via ps, for hook commands where stdout is piped
 *
 * @returns true if the write succeeded via any strategy
 *
 * @example
 *   writeTitle("Claude: implement oauth callback fix");
 */
export function writeTitle(title: string): boolean {
  const seq = oscSequence(title);
  const ttyPath = process.env["AGENT_TITLE_TTY"];

  // Strategy 1: explicit TTY path from env
  if (ttyPath) {
    return writeTo(ttyPath, seq);
  }

  // Strategy 2: stdout is a real TTY
  if (process.stdout.isTTY) {
    try {
      process.stdout.write(seq);
      return true;
    } catch {
      // fall through
    }
  }

  // Strategy 3: parent process TTY via ps.
  // When spawned as a hook command, stdout is piped and /dev/tty may not work,
  // but the parent (Claude Code) has a real TTY we can write to.
  const parentTTY = resolveParentTTY();
  if (parentTTY) {
    const ok = writeTo(parentTTY, seq);
    if (ok) return true;
  }

  // No specific TTY found — skip the write rather than falling back to
  // /dev/tty, which can route to the wrong terminal when agents (e.g. Codex
  // embedded inside Cursor) fire from processes with no controlling terminal.
  return false;
}

/**
 * Detect an ancestor process's TTY via `ps`.
 * Walks up from the parent to find the first ancestor with a real TTY.
 * Returns a device path like `/dev/ttys068`, or null if unavailable.
 *
 * In hook context the chain is typically:
 *   agent-title → sh (no TTY) → claude (ttys068)
 * so we need to walk past intermediate shell processes.
 */
function resolveParentTTY(): string | null {
  const maxDepth = 5;

  try {
    let pid = process.ppid;

    for (let i = 0; i < maxDepth; i++) {
      if (!pid || pid <= 1) return null;

      const result = spawnSync("ps", ["-p", String(pid), "-o", "tty=,ppid="], {
        encoding: "utf-8",
        timeout: 2000,
      });

      const output = (result.stdout ?? "").trim();
      if (!output) return null;

      // Output format: "ttys068  1234" or "??  1234"
      const parts = output.split(/\s+/);
      const ttyName = parts[0] ?? "";
      const nextPid = parseInt(parts[1] ?? "", 10);

      if (ttyName && ttyName !== "?" && ttyName !== "??") {
        const devPath = ttyName.startsWith("/dev/") ? ttyName : `/dev/${ttyName}`;
        return devPath;
      }

      // This ancestor has no TTY — walk up to its parent
      pid = nextPid;
    }

    return null;
  } catch {
    return null;
  }
}

function readAncestorProcess(pid: number): { command: string; ppid: number } | null {
  try {
    const result = spawnSync("ps", ["-p", String(pid), "-o", "ppid=,command="], {
      encoding: "utf-8",
      timeout: 2000,
    });
    const output = (result.stdout ?? "").trim();
    if (!output) return null;

    const match = output.match(/^(\d+)\s+(.*)$/);
    if (!match) return null;

    return {
      ppid: Number.parseInt(match[1]!, 10),
      command: match[2]!,
    };
  } catch {
    return null;
  }
}

function isInteractiveCodexCommand(command: string): boolean {
  return /(^|[\/\s])codex(\s|$)/.test(command) && !command.includes("app-server");
}

export function hasCodexTerminalAncestor(): boolean {
  const maxDepth = 2;

  let pid = process.ppid;
  for (let i = 0; i < maxDepth; i++) {
    if (!pid || pid <= 1) return false;

    const info = readAncestorProcess(pid);
    if (!info) return false;
    if (isInteractiveCodexCommand(info.command)) {
      return true;
    }

    pid = info.ppid;
  }

  return false;
}

/** Write raw bytes to a path, returning success. */
function writeTo(path: string, data: string): boolean {
  try {
    const fd = openSync(path, "w");
    writeSync(fd, data);
    closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write a title to the terminal at multiple intervals via a detached process.
 *
 * Cursor overwrites the tab title (e.g. "Cursor Hook Check") at
 * unpredictable times after the beforeSubmitPrompt hook exits.
 * A single deferred write often loses the race.  Writing at several
 * intervals (200 ms, 600 ms, 1.5 s) makes it virtually certain that
 * at least one write lands after Cursor's last overwrite.
 */
export function writeTitleDeferred(
  title: string,
  delays: number[] = [200, 600, 1500],
): boolean {
  const ttyPath =
    process.env["AGENT_TITLE_TTY"] ??
    resolveParentTTY();

  if (!ttyPath) return false;

  const escaped = title.replace(/'/g, "'\\''");
  const writeCmd = `printf '\\033]0;${escaped}\\007' > '${ttyPath}'`;

  // Build sequential sleep-then-write commands with cumulative delays.
  // e.g. sleep 0.2 && write; sleep 0.4 && write; sleep 0.9 && write
  let prev = 0;
  const parts = delays.map((ms) => {
    const delta = (ms - prev) / 1000;
    prev = ms;
    return `sleep ${delta} && ${writeCmd}`;
  });

  const child = spawn("sh", ["-c", parts.join("; ")], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return true;
}

/** Check whether stdout is connected to a TTY. */
export function isTTY(): boolean {
  return process.stdout.isTTY ?? false;
}

/**
 * Probe all title-write strategies and report which one works.
 * Used by `agent-title doctor` for diagnostics.
 */
export function testTitleWrite(): { ok: boolean; method: string; error?: string } {
  const ttyPath = process.env["AGENT_TITLE_TTY"];

  if (ttyPath) {
    const ok = writeTo(ttyPath, oscSequence("agent-title:test"));
    return { ok, method: `env:${ttyPath}` };
  }

  if (process.stdout.isTTY) {
    try {
      process.stdout.write(oscSequence("agent-title:test"));
      return { ok: true, method: "stdout" };
    } catch (e) {
      return { ok: false, method: "stdout", error: String(e) };
    }
  }

  const parentTTY = resolveParentTTY();
  if (parentTTY) {
    const ok = writeTo(parentTTY, oscSequence("agent-title:test"));
    if (ok) return { ok: true, method: `parent-tty:${parentTTY}` };
  }

  return { ok: false, method: "none", error: "No TTY found (env, stdout, or parent process)" };
}
