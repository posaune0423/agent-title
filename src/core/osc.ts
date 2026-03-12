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
 *   4. /dev/tty                → controlling terminal fallback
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
 *   4. /dev/tty        — controlling terminal fallback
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

  // Strategy 4: /dev/tty — the controlling terminal.
  return writeTo("/dev/tty", seq);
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
 * Write a title to the terminal after a short delay via a detached process.
 *
 * Cursor overwrites the tab title with "Cursor Hook Check" after the
 * beforeSubmitPrompt hook exits. By deferring the OSC write, we let
 * Cursor finish its hook UI, then reassert our title.
 */
export function writeTitleDeferred(title: string, delayMs = 300): boolean {
  const ttyPath =
    process.env["AGENT_TITLE_TTY"] ??
    resolveParentTTY() ??
    "/dev/tty";

  const escaped = title.replace(/'/g, "'\\''");
  const child = spawn(
    "sh",
    ["-c", `sleep ${delayMs / 1000} && printf '\\033]0;${escaped}\\007' > '${ttyPath}'`],
    { detached: true, stdio: "ignore" },
  );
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

  const ok = writeTo("/dev/tty", oscSequence("agent-title:test"));
  return { ok, method: "/dev/tty", error: ok ? undefined : "Could not open /dev/tty" };
}
