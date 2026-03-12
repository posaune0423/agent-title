import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { join } from "node:path";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";

const CLI_PATH = join(import.meta.dir, "../../src/cli.ts");
const PROJECT_ROOT = join(import.meta.dir, "../..");
const CURSOR_PREFIX = "➜ ";

function spawnCli(args: string[], opts: { env?: Record<string, string | undefined> } = {}) {
  return Bun.spawn(["bun", "run", CLI_PATH, ...args], {
    cwd: PROJECT_ROOT,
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

describe("doctor", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "agent-title-doctor-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  async function seedState() {
    const cacheDir = join(tempDir, ".cache", "agent-title");
    await mkdir(cacheDir, { recursive: true });
    await Bun.write(
      join(cacheDir, "state.json"),
      JSON.stringify({
        version: 1,
        sessions: {
          "cursor:cursor-1": {
            source: "cursor",
            sessionId: "cursor-1",
            title: `${CURSOR_PREFIX}unrelated session`,
            createdAt: "2026-03-13T00:00:00.000Z",
            updatedAt: "2026-03-13T00:00:00.000Z",
          },
        },
      }),
    );
  }

  test("does not restore the latest saved session title into the active terminal", async () => {
    await seedState();

    const ttyCapturePath = join(tempDir, "tty-capture.txt");
    const proc = spawnCli(["doctor"], {
      env: {
        HOME: tempDir,
        AGENT_TITLE_TTY: ttyCapturePath,
      },
    });

    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);

    const ttyCapture = await Bun.file(ttyCapturePath).text();
    expect(ttyCapture).not.toContain(`${CURSOR_PREFIX}unrelated session`);
  });
});
