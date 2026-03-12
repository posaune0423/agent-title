import { test, expect, describe } from "bun:test";
import { sanitize, truncate, generateTitle, buildPrefix } from "../../src/core/title.ts";
import type { SessionState } from "../../src/core/types.ts";

const CLAUDE_PREFIX = "✳ ";
const CODEX_PREFIX = "⌘ ";
const CURSOR_PREFIX = "➜ ";

describe("sanitize", () => {
  test("strips newlines and tabs", () => {
    expect(sanitize("hello\nworld\ttab")).toBe("hello world tab");
  });

  test("strips control characters", () => {
    expect(sanitize("foo\x00bar\x1fbaz\x7f")).toBe("foobarbaz");
  });

  test("collapses multiple spaces", () => {
    expect(sanitize("foo   bar    baz")).toBe("foo bar baz");
  });

  test("trims leading and trailing whitespace", () => {
    expect(sanitize("  hello  ")).toBe("hello");
  });

  test("handles mixed control chars and spaces", () => {
    expect(sanitize("\n  implement\t\toauth  callback\n")).toBe("implement oauth callback");
  });

  test("returns empty for empty input", () => {
    expect(sanitize("")).toBe("");
  });
});

describe("truncate", () => {
  test("returns original when under limit", () => {
    expect(truncate("short", 20)).toBe("short");
  });

  test("returns original when exactly at limit", () => {
    expect(truncate("12345", 5)).toBe("12345");
  });

  test("truncates with ellipsis when over limit", () => {
    expect(truncate("hello world", 6)).toBe("hello…");
  });

  test("handles single char limit", () => {
    expect(truncate("ab", 1)).toBe("…");
  });
});

describe("generateTitle", () => {
  function makeSession(overrides: Partial<SessionState>): SessionState {
    return {
      source: "claude",
      sessionId: "test-session",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...overrides,
    };
  }

  test("uses firstUserText as body", () => {
    const title = generateTitle(
      makeSession({ firstUserText: "implement oauth" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(title).toBe(`${CLAUDE_PREFIX}implement oauth`);
  });

  test("falls back to latestUserText", () => {
    const title = generateTitle(
      makeSession({ latestUserText: "fix tests" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(title).toBe(`${CLAUDE_PREFIX}fix tests`);
  });

  test("falls back to sessionId", () => {
    const title = generateTitle(makeSession({}), {
      maxLength: 60,
      prefixEnabled: true,
    });
    expect(title).toBe(`${CLAUDE_PREFIX}test-session`);
  });

  test("builds icon prefixes for each source", () => {
    expect(buildPrefix("claude")).toBe(CLAUDE_PREFIX);
    expect(buildPrefix("codex")).toBe(CODEX_PREFIX);
    expect(buildPrefix("cursor")).toBe(CURSOR_PREFIX);
  });

  test("uses standard Unicode symbols instead of Private Use Area glyphs", () => {
    const prefixes = [buildPrefix("claude"), buildPrefix("codex"), buildPrefix("cursor")];
    for (const prefix of prefixes) {
      const codePoint = prefix.codePointAt(0);
      expect(codePoint).toBeDefined();
      expect(codePoint! >= 0xe000 && codePoint! <= 0xf8ff).toBe(false);
    }
  });

  test("prefixes with source icon", () => {
    const claude = generateTitle(
      makeSession({ source: "claude", firstUserText: "a" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(claude.startsWith(CLAUDE_PREFIX)).toBe(true);

    const codex = generateTitle(
      makeSession({ source: "codex", firstUserText: "a" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(codex.startsWith(CODEX_PREFIX)).toBe(true);

    const cursor = generateTitle(
      makeSession({ source: "cursor", firstUserText: "a" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(cursor.startsWith(CURSOR_PREFIX)).toBe(true);
  });

  test("uses default maxLength of 16", () => {
    const title = generateTitle(
      makeSession({ firstUserText: "1234567890abcdef" }),
    );
    expect(title).toBe(`${CLAUDE_PREFIX}1234567890abc…`);
  });

  test("respects maxLength", () => {
    const title = generateTitle(
      makeSession({ firstUserText: "a very long prompt that should be truncated" }),
      { maxLength: 25, prefixEnabled: true },
    );
    expect(title.length).toBeLessThanOrEqual(25);
  });

  test("disables prefix", () => {
    const title = generateTitle(
      makeSession({ firstUserText: "no prefix" }),
      { maxLength: 60, prefixEnabled: false },
    );
    expect(title).toBe("no prefix");
  });

  test("sanitizes body text", () => {
    const title = generateTitle(
      makeSession({ firstUserText: "fix\nbug\tin  prod" }),
      { maxLength: 60, prefixEnabled: true },
    );
    expect(title).toBe(`${CLAUDE_PREFIX}fix bug in prod`);
  });

  test("keeps the Codex new thread placeholder untruncated", () => {
    const title = generateTitle(
      makeSession({ source: "codex", titleHint: "new thread" }),
    );
    expect(title).toBe(`${CODEX_PREFIX}new thread`);
  });
});
