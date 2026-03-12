import { test, expect, describe } from "bun:test";
import { mergeSession, sessionKey } from "../../src/core/store.ts";
import type { SessionState } from "../../src/core/types.ts";

describe("sessionKey", () => {
  test("joins source and sessionId", () => {
    expect(sessionKey("claude", "abc")).toBe("claude:abc");
  });
});

describe("mergeSession", () => {
  test("creates new session from scratch", () => {
    const result = mergeSession(undefined, {
      source: "claude",
      sessionId: "s1",
      cwd: "/proj",
      latestUserText: "hello",
    });

    expect(result.source).toBe("claude");
    expect(result.sessionId).toBe("s1");
    expect(result.cwd).toBe("/proj");
    expect(result.firstUserText).toBe("hello");
    expect(result.latestUserText).toBe("hello");
    expect(result.createdAt).toBeTruthy();
    expect(result.updatedAt).toBeTruthy();
  });

  test("preserves firstUserText on subsequent updates", () => {
    const existing: SessionState = {
      source: "claude",
      sessionId: "s1",
      firstUserText: "original prompt",
      latestUserText: "original prompt",
      createdAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:00:00Z",
    };

    const result = mergeSession(existing, {
      source: "claude",
      sessionId: "s1",
      latestUserText: "follow up",
      firstUserText: "should be ignored",
    });

    expect(result.firstUserText).toBe("original prompt");
    expect(result.latestUserText).toBe("follow up");
  });

  test("updates cwd when new value provided", () => {
    const existing: SessionState = {
      source: "codex",
      sessionId: "t1",
      cwd: "/old",
      createdAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:00:00Z",
    };

    const result = mergeSession(existing, {
      source: "codex",
      sessionId: "t1",
      cwd: "/new",
    });

    expect(result.cwd).toBe("/new");
  });

  test("keeps existing cwd when update has none", () => {
    const existing: SessionState = {
      source: "codex",
      sessionId: "t1",
      cwd: "/keep",
      createdAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:00:00Z",
    };

    const result = mergeSession(existing, {
      source: "codex",
      sessionId: "t1",
    });

    expect(result.cwd).toBe("/keep");
  });

  test("updates updatedAt on merge", () => {
    const existing: SessionState = {
      source: "claude",
      sessionId: "s1",
      createdAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:00:00Z",
    };

    const result = mergeSession(existing, {
      source: "claude",
      sessionId: "s1",
      latestAssistantText: "done",
    });

    expect(result.createdAt).toBe("2025-01-01T00:00:00Z");
    expect(result.updatedAt).not.toBe("2025-01-01T00:00:00Z");
  });

  test("sets firstUserText from latestUserText when no explicit firstUserText", () => {
    const result = mergeSession(undefined, {
      source: "cursor",
      sessionId: "c1",
      latestUserText: "initial query",
    });

    expect(result.firstUserText).toBe("initial query");
  });
});
