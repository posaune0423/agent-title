import { test, expect, describe } from "bun:test";
import { parseClaude } from "../../src/adapters/claude.ts";
import { parseCodex } from "../../src/adapters/codex.ts";
import { parseCursor } from "../../src/adapters/cursor.ts";

describe("Claude adapter", () => {
  test("parses UserPromptSubmit payload", () => {
    const result = parseClaude({
      session_id: "abc-123",
      cwd: "/project",
      transcript_path: "/tmp/transcript",
      event: "UserPromptSubmit",
      prompt: "implement oauth callback",
    });

    expect(result.source).toBe("claude");
    expect(result.sessionId).toBe("abc-123");
    expect(result.cwd).toBe("/project");
    expect(result.transcriptPath).toBe("/tmp/transcript");
    expect(result.firstUserText).toBe("implement oauth callback");
    expect(result.latestUserText).toBe("implement oauth callback");
  });

  test("parses Stop payload", () => {
    const result = parseClaude({
      session_id: "abc-123",
      event: "Stop",
      last_assistant_message: "Done, I implemented the fix.",
    });

    expect(result.latestAssistantText).toBe("Done, I implemented the fix.");
    expect(result.latestUserText).toBeUndefined();
  });

  test("handles camelCase field variants", () => {
    const result = parseClaude({
      sessionId: "def-456",
      transcriptPath: "/t",
      userMessage: "test",
      lastAssistantMessage: "ok",
    });

    expect(result.sessionId).toBe("def-456");
    expect(result.transcriptPath).toBe("/t");
    expect(result.latestUserText).toBe("test");
    expect(result.latestAssistantText).toBe("ok");
  });

  test("extracts user text from message object with content string", () => {
    const result = parseClaude({
      session_id: "msg-1",
      message: { role: "user", content: "fix the login bug" },
    });
    expect(result.latestUserText).toBe("fix the login bug");
  });

  test("extracts user text from message object with content array", () => {
    const result = parseClaude({
      session_id: "msg-2",
      message: {
        role: "user",
        content: [
          { type: "text", text: "refactor the auth module" },
        ],
      },
    });
    expect(result.latestUserText).toBe("refactor the auth module");
  });

  test("extracts user text from plain message string", () => {
    const result = parseClaude({
      session_id: "msg-3",
      message: "simple string message",
    });
    expect(result.latestUserText).toBe("simple string message");
  });

  test("throws on missing session_id", () => {
    expect(() => parseClaude({ prompt: "hello" })).toThrow("missing session_id");
  });

  test("throws on non-object input", () => {
    expect(() => parseClaude(null)).toThrow("must be a JSON object");
    expect(() => parseClaude("string")).toThrow("must be a JSON object");
  });
});

describe("Codex adapter", () => {
  test("parses snake_case payload", () => {
    const result = parseCodex({
      thread_id: "t-001",
      cwd: "/work",
      input_messages: [{ content: "backtest pnl drift" }],
      last_assistant_message: "Analysis complete.",
    });

    expect(result.source).toBe("codex");
    expect(result.sessionId).toBe("t-001");
    expect(result.cwd).toBe("/work");
    expect(result.firstUserText).toBe("backtest pnl drift");
    expect(result.latestAssistantText).toBe("Analysis complete.");
  });

  test("parses kebab-case payload", () => {
    const result = parseCodex({
      "thread-id": "t-002",
      "input-messages": ["simple string message"],
      "last-assistant-message": "done",
    });

    expect(result.sessionId).toBe("t-002");
    expect(result.firstUserText).toBe("simple string message");
    expect(result.latestAssistantText).toBe("done");
  });

  test("falls back to prompt field", () => {
    const result = parseCodex({
      thread_id: "t-003",
      prompt: "fallback prompt",
    });

    expect(result.firstUserText).toBe("fallback prompt");
  });

  test("handles message object with text field", () => {
    const result = parseCodex({
      thread_id: "t-004",
      input_messages: [{ text: "text field variant" }],
    });

    expect(result.firstUserText).toBe("text field variant");
  });

  test("parses current Codex payloads with session_id and text", () => {
    const result = parseCodex({
      session_id: "s-005",
      cwd: "/workspace",
      text: "investigate terminal title mismatch",
    });

    expect(result.sessionId).toBe("s-005");
    expect(result.cwd).toBe("/workspace");
    expect(result.firstUserText).toBe("investigate terminal title mismatch");
    expect(result.latestUserText).toBe("investigate terminal title mismatch");
  });

  test("throws on missing session identifier", () => {
    expect(() => parseCodex({ prompt: "hello" })).toThrow("missing thread_id/session_id");
  });
});

describe("Cursor adapter", () => {
  test("parses real beforeSubmitPrompt payload", () => {
    const result = parseCursor({
      conversation_id: "668320d2-2fd8-4888-b33c-2a466fec86e7",
      generation_id: "490b90b7-a2ce-4c2c-bb76-cb77b125df2f",
      prompt: "verify tab title change",
      workspace_roots: ["/Users/me/project"],
      hook_event_name: "beforeSubmitPrompt",
    });

    expect(result.source).toBe("cursor");
    expect(result.sessionId).toBe("668320d2-2fd8-4888-b33c-2a466fec86e7");
    expect(result.cwd).toBe("/Users/me/project");
    expect(result.firstUserText).toBe("verify tab title change");
    expect(result.latestUserText).toBe("verify tab title change");
  });

  test("parses legacy payload with session_id", () => {
    const result = parseCursor({
      session_id: "cur-1",
      cwd: "/project",
      prompt: "ui polish for agent dashboard",
    });

    expect(result.source).toBe("cursor");
    expect(result.sessionId).toBe("cur-1");
    expect(result.cwd).toBe("/project");
    expect(result.firstUserText).toBe("ui polish for agent dashboard");
  });

  test("accepts alternative field names", () => {
    const result = parseCursor({
      id: "cur-2",
      workspace: "/ws",
      query: "refactor components",
      response: "Refactoring complete.",
    });

    expect(result.sessionId).toBe("cur-2");
    expect(result.cwd).toBe("/ws");
    expect(result.latestUserText).toBe("refactor components");
    expect(result.latestAssistantText).toBe("Refactoring complete.");
  });

  test("prefers conversation_id over session_id", () => {
    const result = parseCursor({
      conversation_id: "conv-1",
      session_id: "sess-1",
      prompt: "test priority",
    });

    expect(result.sessionId).toBe("conv-1");
  });

  test("extracts cwd from workspace_roots array", () => {
    const result = parseCursor({
      conversation_id: "conv-2",
      workspace_roots: ["/first", "/second"],
    });

    expect(result.cwd).toBe("/first");
  });

  test("throws on missing session identifier", () => {
    expect(() => parseCursor({ prompt: "hello" })).toThrow("missing session identifier");
  });
});
