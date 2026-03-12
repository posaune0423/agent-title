import { test, expect, describe } from "bun:test";
import { normalizeAndMerge } from "../../src/core/normalize.ts";
import type { StateFile } from "../../src/core/types.ts";

const CLAUDE_PREFIX = "✳ ";
const CODEX_PREFIX = "⌘ ";

describe("normalizeAndMerge", () => {
  const emptyState: StateFile = { version: 1, sessions: {} };

  test("creates new session and generates title", () => {
    const { state, session } = normalizeAndMerge(emptyState, {
      source: "claude",
      sessionId: "s1",
      cwd: "/proj",
      latestUserText: "implement oauth callback fix",
    });

    expect(session.title).toBe(`${CLAUDE_PREFIX}implement oau…`);
    expect(session.firstUserText).toBe("implement oauth callback fix");
    expect(state.sessions["claude:s1"]).toBeDefined();
  });

  test("preserves firstUserText on update", () => {
    const { state: state1 } = normalizeAndMerge(emptyState, {
      source: "codex",
      sessionId: "t1",
      latestUserText: "original",
    });

    const { session } = normalizeAndMerge(state1, {
      source: "codex",
      sessionId: "t1",
      latestUserText: "follow up",
    });

    expect(session.firstUserText).toBe("original");
    expect(session.latestUserText).toBe("follow up");
    expect(session.title).toBe(`${CODEX_PREFIX}original`);
  });

  test("handles multiple sources independently", () => {
    const { state: s1 } = normalizeAndMerge(emptyState, {
      source: "claude",
      sessionId: "a",
      latestUserText: "claude task",
    });

    const { state: s2 } = normalizeAndMerge(s1, {
      source: "codex",
      sessionId: "b",
      latestUserText: "codex task",
    });

    expect(Object.keys(s2.sessions)).toHaveLength(2);
    expect(s2.sessions["claude:a"]?.title).toBe(`${CLAUDE_PREFIX}claude task`);
    expect(s2.sessions["codex:b"]?.title).toBe(`${CODEX_PREFIX}codex task`);
  });
});
