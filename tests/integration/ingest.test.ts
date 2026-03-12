import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { join } from "node:path";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";

const CLI_PATH = join(import.meta.dir, "../../src/cli.ts");
const PROJECT_ROOT = join(import.meta.dir, "../..");

function spawnCli(args: string[], opts: { env?: Record<string, string | undefined>; cwd?: string } = {}) {
  return Bun.spawn(["bun", "run", CLI_PATH, ...args], {
    cwd: opts.cwd ?? PROJECT_ROOT,
    env: { ...process.env, ...opts.env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("ingest → state update", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "agent-title-test-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  function stateFilePath() {
    return join(tempDir, ".cache", "agent-title", "state.json");
  }

  async function readState() {
    const file = Bun.file(stateFilePath());
    return (await file.exists()) ? file.json() : null;
  }

  test("claude payload -> ingest -> state persisted", async () => {
    const payload = JSON.stringify({
      session_id: "int-test-1",
      cwd: "/test/project",
      event: "UserPromptSubmit",
      prompt: "implement oauth callback fix",
    });

    const proc = spawnCli(
      ["ingest", "--source", "claude", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    expect(state).not.toBeNull();

    const session = state.sessions["claude:int-test-1"];
    expect(session).toBeDefined();
    expect(session.firstUserText).toBe("implement oauth callback fix");
    expect(session.title).toContain("Claude:");
    expect(session.cwd).toBe("/test/project");
  });

  test("codex payload -> ingest -> title generated", async () => {
    const payload = JSON.stringify({
      thread_id: "codex-t1",
      cwd: "/work",
      input_messages: [{ content: "backtest pnl drift investigation" }],
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:codex-t1"];
    expect(session).toBeDefined();
    expect(session.title).toBe("Codex: backtest pnl drift investigation");
  });

  test("current Codex payload with session_id -> ingest -> title generated", async () => {
    const payload = JSON.stringify({
      session_id: "codex-s1",
      cwd: "/work/current",
      text: "investigate stale terminal title",
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:codex-s1"];
    expect(session).toBeDefined();
    expect(session.title).toBe("Codex: investigate stale terminal title");
  });

  test("Codex notify payload passed as a positional JSON argument -> ingest -> title generated", async () => {
    const payload = JSON.stringify({
      "thread-id": "codex-notify-1",
      cwd: "/work/notify",
      "input-messages": ["use notify payload directly"],
      "last-assistant-message": "Done.",
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:codex-notify-1"];
    expect(session).toBeDefined();
    expect(session.cwd).toBe("/work/notify");
    expect(session.title).toBe("Codex: use notify payload directly");
  });

  test("resume preserves firstUserText", async () => {
    const first = JSON.stringify({
      session_id: "resume-1",
      event: "UserPromptSubmit",
      prompt: "original task",
    });
    const second = JSON.stringify({
      session_id: "resume-1",
      event: "UserPromptSubmit",
      prompt: "follow up question",
    });

    await spawnCli(
      ["ingest", "--source", "claude", "--payload", first],
      { env: { HOME: tempDir } },
    ).exited;

    await spawnCli(
      ["ingest", "--source", "claude", "--payload", second],
      { env: { HOME: tempDir } },
    ).exited;

    const state = await readState();
    const session = state.sessions["claude:resume-1"];
    expect(session.firstUserText).toBe("original task");
    expect(session.latestUserText).toBe("follow up question");
    expect(session.title).toBe("Claude: original task");
  });

  test("thread switch updates title to new session", async () => {
    const sessionA = JSON.stringify({
      session_id: "thread-a",
      prompt: "task A",
    });
    const sessionB = JSON.stringify({
      session_id: "thread-b",
      prompt: "task B",
    });

    await spawnCli(
      ["ingest", "--source", "claude", "--payload", sessionA],
      { env: { HOME: tempDir } },
    ).exited;

    await spawnCli(
      ["ingest", "--source", "claude", "--payload", sessionB],
      { env: { HOME: tempDir } },
    ).exited;

    const state = await readState();
    expect(state.sessions["claude:thread-a"].title).toBe("Claude: task A");
    expect(state.sessions["claude:thread-b"].title).toBe("Claude: task B");
  });

  test("ingest succeeds when stdout is piped (hook context)", async () => {
    const payload = JSON.stringify({
      session_id: "hook-test-1",
      event: "UserPromptSubmit",
      prompt: "fix the auth bug",
    });

    const proc = spawnCli(
      ["ingest", "--source", "claude", "--payload", payload],
      { env: { HOME: tempDir, AGENT_TITLE_DEBUG: "1" } },
    );

    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
  });
});

describe("ls", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "agent-title-test-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  async function seedState(sessions: Record<string, unknown>) {
    const cacheDir = join(tempDir, ".cache", "agent-title");
    await mkdir(cacheDir, { recursive: true });
    await Bun.write(
      join(cacheDir, "state.json"),
      JSON.stringify({ version: 1, sessions }),
    );
  }

  async function readState() {
    const file = Bun.file(join(tempDir, ".cache", "agent-title", "state.json"));
    return (await file.exists()) ? file.json() : null;
  }

  async function seedCodexHistory(lines: unknown[]) {
    const codexDir = join(tempDir, ".codex");
    await mkdir(codexDir, { recursive: true });
    await Bun.write(
      join(codexDir, "history.jsonl"),
      lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
    );
  }

  test("returns session list as JSON", async () => {
    await seedState({
      "claude:s1": {
        source: "claude",
        sessionId: "s1",
        title: "Claude: test session",
        firstUserText: "test session",
        createdAt: "2025-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
    });

    const proc = spawnCli(["ls", "--json"], { env: { HOME: tempDir } });
    const output = await new Response(proc.stdout).text();
    await proc.exited;

    const sessions = JSON.parse(output);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].source).toBe("claude");
    expect(sessions[0].title).toBe("Claude: test session");
  });

  test("filters by source", async () => {
    await seedState({
      "claude:s1": {
        source: "claude",
        sessionId: "s1",
        title: "Claude: a",
        createdAt: "2025-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
      "codex:t1": {
        source: "codex",
        sessionId: "t1",
        title: "Codex: b",
        createdAt: "2025-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
    });

    const proc = spawnCli(["ls", "--source", "codex", "--json"], { env: { HOME: tempDir } });
    const output = await new Response(proc.stdout).text();
    await proc.exited;

    const sessions = JSON.parse(output);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].source).toBe("codex");
  });

  test("codex-sync uses latest Codex history entry", async () => {
    await seedCodexHistory([
      { session_id: "old-session", text: "fix auth bug" },
      { session_id: "current-session", text: "investigate stale codex title" },
    ]);

    const proc = spawnCli(["codex-sync"], {
      env: {
        HOME: tempDir,
        CODEX_THREAD_ID: undefined,
      },
    });
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:current-session"];
    expect(session).toBeDefined();
    expect(session.title).toBe("Codex: investigate stale codex title");
  });

  test("codex-sync prefers the notify thread over the latest global history entry", async () => {
    await seedCodexHistory([
      { session_id: "wanted-session", text: "track the active codex thread" },
      { session_id: "other-session", text: "different project prompt" },
    ]);

    const proc = spawnCli(["codex-sync"], {
      env: {
        HOME: tempDir,
        CODEX_THREAD_ID: "wanted-session",
      },
    });
    await proc.exited;

    const state = await readState();
    const wanted = state.sessions["codex:wanted-session"];
    const other = state.sessions["codex:other-session"];
    expect(wanted).toBeDefined();
    expect(wanted.title).toBe("Codex: track the active codex thread");
    expect(other).toBeUndefined();
  });
});
