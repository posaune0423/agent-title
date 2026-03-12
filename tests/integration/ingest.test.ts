import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { join } from "node:path";
import { chmod, mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";

const CLI_PATH = join(import.meta.dir, "../../src/cli.ts");
const PROJECT_ROOT = join(import.meta.dir, "../..");
const CLAUDE_PREFIX = "✳ ";
const CODEX_PREFIX = "⌘ ";
const CURSOR_PREFIX = "➜ ";

function spawnCli(args: string[], opts: { env?: Record<string, string | undefined>; cwd?: string } = {}) {
  return Bun.spawn(["bun", "run", CLI_PATH, ...args], {
    cwd: opts.cwd ?? PROJECT_ROOT,
    env: {
      ...process.env,
      // Clear Cursor context vars by default so non-Cursor tests aren't
      // skipped when the test suite itself runs inside Cursor Agent.
      CURSOR_AGENT: undefined,
      CURSOR_TRACE_ID: undefined,
      ...opts.env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function spawnCliViaFakeCodex(
  tempDir: string,
  args: string[],
  opts: { env?: Record<string, string | undefined>; cwd?: string } = {},
) {
  const fakeCodexPath = join(tempDir, "codex");
  await Bun.write(
    fakeCodexPath,
    `#!/bin/sh\nbun run "${CLI_PATH}" "$@"\n`,
  );
  await chmod(fakeCodexPath, 0o755);

  return Bun.spawn([fakeCodexPath, ...args], {
    cwd: opts.cwd ?? PROJECT_ROOT,
    env: {
      ...process.env,
      CURSOR_AGENT: undefined,
      CURSOR_TRACE_ID: undefined,
      ...opts.env,
    },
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
    expect(session.title).toContain(CLAUDE_PREFIX);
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
    expect(session.title).toBe(`${CODEX_PREFIX}backtest pnl …`);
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
    expect(session.title).toBe(`${CODEX_PREFIX}investigate s…`);
  });

  test("Codex SessionStart payload -> ingest resolves rollout user message for title", async () => {
    const projectDir = join(tempDir, "project-session-start");
    await mkdir(join(tempDir, ".codex", "sessions", "2026", "03", "13"), { recursive: true });
    await mkdir(projectDir, { recursive: true });
    const transcriptPath = join(
      tempDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "13",
      "rollout-2026-03-13T07-20-00-codex-start-1.jsonl",
    );
    await Bun.write(
      transcriptPath,
      [
        {
          timestamp: "2026-03-12T22:20:00.000Z",
          type: "session_meta",
          payload: { id: "codex-start-1", cwd: projectDir },
        },
        {
          timestamp: "2026-03-12T22:20:01.000Z",
          type: "event_msg",
          payload: { type: "user_message", message: "derive from session start rollout" },
        },
      ].map((line) => JSON.stringify(line)).join("\n") + "\n",
    );

    const payload = JSON.stringify({
      session_id: "codex-start-1",
      cwd: projectDir,
      transcript_path: transcriptPath,
      hook_event_name: "SessionStart",
      model: "gpt-5.4",
      permission_mode: "bypassPermissions",
      source: "startup",
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:codex-start-1"];
    expect(session).toBeDefined();
    expect(session.firstUserText).toBe("derive from session start rollout");
    expect(session.transcriptPath).toBe(transcriptPath);
    expect(session.title).toBe(`${CODEX_PREFIX}derive from s…`);
  });

  test("Codex SessionStart payload -> ingest does not emit placeholder stdout", async () => {
    const projectDir = join(tempDir, "project-session-start-stdout");
    await mkdir(join(tempDir, ".codex", "sessions", "2026", "03", "13"), { recursive: true });
    await mkdir(projectDir, { recursive: true });
    const transcriptPath = join(
      tempDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "13",
      "rollout-2026-03-13T07-20-30-codex-start-stdout.jsonl",
    );
    await Bun.write(
      transcriptPath,
      [
        {
          timestamp: "2026-03-12T22:20:30.000Z",
          type: "session_meta",
          payload: { id: "codex-start-stdout", cwd: projectDir },
        },
      ].map((line) => JSON.stringify(line)).join("\n") + "\n",
    );

    const payload = JSON.stringify({
      session_id: "codex-start-stdout",
      cwd: projectDir,
      transcript_path: transcriptPath,
      hook_event_name: "SessionStart",
      model: "gpt-5.4",
      permission_mode: "bypassPermissions",
      source: "startup",
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
  });

  test("Codex SessionStart payload -> ingest falls back to new thread when rollout has no user message", async () => {
    const projectDir = join(tempDir, "project-session-name");
    await mkdir(join(tempDir, ".codex", "sessions", "2026", "03", "13"), { recursive: true });
    await mkdir(projectDir, { recursive: true });
    const transcriptPath = join(
      tempDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "13",
      "rollout-2026-03-13T07-21-00-codex-start-2.jsonl",
    );
    await Bun.write(
      transcriptPath,
      [
        {
          timestamp: "2026-03-12T22:21:00.000Z",
          type: "session_meta",
          payload: { id: "codex-start-2", cwd: projectDir },
        },
      ].map((line) => JSON.stringify(line)).join("\n") + "\n",
    );

    const payload = JSON.stringify({
      session_id: "codex-start-2",
      cwd: projectDir,
      transcript_path: transcriptPath,
      hook_event_name: "SessionStart",
      model: "gpt-5.4",
      permission_mode: "bypassPermissions",
      source: "startup",
    });

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      { env: { HOME: tempDir } },
    );
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:codex-start-2"];
    expect(session).toBeDefined();
    expect(session.firstUserText).toBeUndefined();
    expect(session.title).toBe(`${CODEX_PREFIX}new thread`);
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
    expect(session.title).toBe(`${CODEX_PREFIX}use notify pa…`);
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
    expect(session.title).toBe(`${CLAUDE_PREFIX}original task`);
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
    expect(state.sessions["claude:thread-a"].title).toBe(`${CLAUDE_PREFIX}task A`);
    expect(state.sessions["claude:thread-b"].title).toBe(`${CLAUDE_PREFIX}task B`);
  });

  test("codex ingest still updates the Codex tab inside Cursor-hosted terminals", async () => {
    const payload = JSON.stringify({
      thread_id: "codex-cursor-1",
      cwd: "/work",
      input_messages: [{ content: "should still title the codex tab" }],
    });
    const ttyCapturePath = join(tempDir, "codex-tty.txt");

    const proc = spawnCli(
      ["ingest", "--source", "codex", "--payload", payload],
      {
        env: {
          HOME: tempDir,
          CURSOR_TRACE_ID: "abc123",
          AGENT_TITLE_TTY: ttyCapturePath,
        },
      },
    );
    await proc.exited;

    const state = await readState();
    expect(state).not.toBeNull();
    expect(state.sessions["codex:codex-cursor-1"]?.title).toBe(`${CODEX_PREFIX}should still …`);

    const ttyOutput = await Bun.file(ttyCapturePath).text();
    expect(ttyOutput).toContain(`${CODEX_PREFIX}should still …`);
  });

  test("cursor ingest works inside Cursor context", async () => {
    const payload = JSON.stringify({
      conversation_id: "cursor-ok-1",
      prompt: "this should work in Cursor context",
      workspace_roots: ["/project"],
      hook_event_name: "beforeSubmitPrompt",
    });

    const proc = spawnCli(
      ["ingest", "--source", "cursor", "--payload", payload],
      {
        env: {
          HOME: tempDir,
          CURSOR_AGENT: "1",
          AGENT_TITLE_DISABLE_CODEX_ANCESTOR_GUARD: "1",
        },
      },
    );
    await proc.exited;

    const state = await readState();
    expect(state).not.toBeNull();
    const session = state.sessions["cursor:cursor-ok-1"];
    expect(session).toBeDefined();
    expect(session.title).toContain(CURSOR_PREFIX);
  });

  test("cursor ingest skips when the terminal ancestor is Codex", async () => {
    const payload = JSON.stringify({
      conversation_id: "cursor-should-skip-1",
      prompt: "should not overwrite codex terminal titles",
      workspace_roots: ["/project"],
      hook_event_name: "beforeSubmitPrompt",
    });
    const ttyCapturePath = join(tempDir, "cursor-codex-tty.txt");

    const proc = await spawnCliViaFakeCodex(
      tempDir,
      ["ingest", "--source", "cursor", "--payload", payload],
      {
        env: {
          HOME: tempDir,
          CURSOR_AGENT: "1",
          AGENT_TITLE_TTY: ttyCapturePath,
        },
      },
    );
    await proc.exited;

    const state = await readState();
    expect(state).toBeNull();
    expect(await Bun.file(ttyCapturePath).exists()).toBe(false);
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

  async function seedCodexRollout(sessionId: string, cwd: string, entries: unknown[]) {
    const dir = join(tempDir, ".codex", "sessions", "2026", "03", "13");
    await mkdir(dir, { recursive: true });
    await Bun.write(
      join(dir, `rollout-2026-03-13T07-10-00-${sessionId}.jsonl`),
      entries.map((line) => JSON.stringify(line)).join("\n") + "\n",
    );
  }

  test("returns session list as JSON", async () => {
    await seedState({
      "claude:s1": {
        source: "claude",
        sessionId: "s1",
        title: `${CLAUDE_PREFIX}test session`,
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
    expect(sessions[0].title).toBe(`${CLAUDE_PREFIX}test session`);
  });

  test("filters by source", async () => {
    await seedState({
      "claude:s1": {
        source: "claude",
        sessionId: "s1",
        title: `${CLAUDE_PREFIX}a`,
        createdAt: "2025-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
      "codex:t1": {
        source: "codex",
        sessionId: "t1",
        title: `${CODEX_PREFIX}b`,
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
    expect(session.title).toBe(`${CODEX_PREFIX}investigate s…`);
  });

  test("codex-sync still updates the Codex tab inside Cursor-hosted terminals", async () => {
    await seedCodexHistory([
      { session_id: "codex-cursor-1", text: "should update the codex tab" },
    ]);
    const ttyCapturePath = join(tempDir, "codex-sync-tty.txt");

    const proc = spawnCli(["codex-sync"], {
      env: {
        HOME: tempDir,
        CURSOR_AGENT: "1",
        AGENT_TITLE_TTY: ttyCapturePath,
      },
    });
    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);

    const state = await readState();
    expect(state).not.toBeNull();
    expect(state.sessions["codex:codex-cursor-1"]?.title).toBe(`${CODEX_PREFIX}should update…`);

    const ttyOutput = await Bun.file(ttyCapturePath).text();
    expect(ttyOutput).toContain(`${CODEX_PREFIX}should update…`);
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
    expect(wanted.title).toBe(`${CODEX_PREFIX}track the act…`);
    expect(other).toBeUndefined();
  });

  test("codex-sync falls back to rollout JSONL for the current cwd", async () => {
    const projectDir = join(tempDir, "project-a");
    await mkdir(projectDir, { recursive: true });
    await seedCodexRollout("rollout-session-1", projectDir, [
      {
        timestamp: "2026-03-12T22:10:00.000Z",
        type: "session_meta",
        payload: {
          id: "rollout-session-1",
          cwd: projectDir,
        },
      },
      {
        timestamp: "2026-03-12T22:10:01.000Z",
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "derive title from rollout json",
        },
      },
    ]);

    const proc = spawnCli(["codex-sync"], {
      env: { HOME: tempDir },
      cwd: projectDir,
    });
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:rollout-session-1"];
    expect(session).toBeDefined();
    expect(session.title).toBe(`${CODEX_PREFIX}derive title …`);
    expect(session.cwd).toBe(projectDir);
  });

  test("agent-title with no command defaults to Codex sync using rollout JSONL", async () => {
    const projectDir = join(tempDir, "project-b");
    await mkdir(projectDir, { recursive: true });
    await seedCodexRollout("rollout-session-2", projectDir, [
      {
        timestamp: "2026-03-12T22:11:00.000Z",
        type: "session_meta",
        payload: {
          id: "rollout-session-2",
          cwd: projectDir,
        },
      },
      {
        timestamp: "2026-03-12T22:11:01.000Z",
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "default command should sync title",
        },
      },
    ]);

    const proc = spawnCli([], {
      env: { HOME: tempDir },
      cwd: projectDir,
    });
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:rollout-session-2"];
    expect(session).toBeDefined();
    expect(session.title).toBe(`${CODEX_PREFIX}default comma…`);
  });

  test("codex-sync falls back to project name when rollout has no user message", async () => {
    const projectDir = join(tempDir, "project-c");
    await mkdir(projectDir, { recursive: true });
    await seedCodexRollout("rollout-session-3", projectDir, [
      {
        timestamp: "2026-03-12T22:12:00.000Z",
        type: "session_meta",
        payload: {
          id: "rollout-session-3",
          cwd: projectDir,
        },
      },
    ]);

    const proc = spawnCli(["codex-sync"], {
      env: { HOME: tempDir },
      cwd: projectDir,
    });
    await proc.exited;

    const state = await readState();
    const session = state.sessions["codex:rollout-session-3"];
    expect(session).toBeDefined();
    expect(session.title).toBe(`${CODEX_PREFIX}project-c`);
  });
});
