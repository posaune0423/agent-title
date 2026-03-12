import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { parseCodex } from "../adapters/codex.ts";
import type { AdapterResult } from "./types.ts";

interface CodexHistoryEntry {
  session_id?: string;
  thread_id?: string;
}

interface CodexRolloutInfo {
  sessionId: string;
  cwd?: string;
  transcriptPath: string;
  firstUserText?: string;
  latestAssistantText?: string;
}

export interface CodexArtifactLookup {
  sessionId?: string;
  cwd?: string;
  transcriptPath?: string;
}

function getCodexHistoryPath(): string {
  return join(homedir(), ".codex", "history.jsonl");
}

function getCodexSessionsPath(): string {
  return join(homedir(), ".codex", "sessions");
}

function getHistoryEntrySessionId(entry: unknown): string | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const data = entry as CodexHistoryEntry;
  return data.session_id ?? data.thread_id;
}

function parseHistoryEntries(raw: string): unknown[] {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error("Codex history is empty");
  }

  return lines.map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error("Codex history entry is not valid JSON");
    }
  });
}

async function readHistoryEntries(): Promise<unknown[]> {
  const historyFile = Bun.file(getCodexHistoryPath());
  if (!(await historyFile.exists())) {
    return [];
  }
  const rawHistory = await historyFile.text();
  return parseHistoryEntries(rawHistory);
}

async function listRolloutFiles(dir: string): Promise<string[]> {
  let entries: Array<{ name: string; isDirectory(): boolean }> = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listRolloutFiles(fullPath)));
    } else if (entry.name.endsWith(".jsonl")) {
      files.push(fullPath);
    }
  }
  return files;
}

async function parseRolloutFile(path: string): Promise<CodexRolloutInfo | null> {
  const raw = await readFile(path, "utf8");
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  let sessionId: string | undefined;
  let cwd: string | undefined;
  let firstUserText: string | undefined;
  let latestAssistantText: string | undefined;

  for (const line of lines) {
    let record: any;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }

    if (record?.type === "session_meta") {
      sessionId = record.payload?.id ?? sessionId;
      cwd = record.payload?.cwd ?? cwd;
      continue;
    }

    if (record?.type === "event_msg" && record.payload?.type === "user_message") {
      const message = record.payload?.message;
      if (typeof message === "string" && !firstUserText) {
        firstUserText = message;
      }
      continue;
    }

    if (
      record?.type === "response_item" &&
      record.payload?.type === "message" &&
      record.payload?.role === "assistant"
    ) {
      const content = record.payload?.content;
      if (Array.isArray(content)) {
        const textPart = content.find((part) => typeof part?.text === "string");
        if (textPart?.text) {
          latestAssistantText = textPart.text;
        }
      }
    }
  }

  if (!sessionId) {
    return null;
  }

  return {
    sessionId,
    cwd,
    transcriptPath: path,
    firstUserText,
    latestAssistantText,
  };
}

function toAdapterResult(rollout: CodexRolloutInfo): AdapterResult {
  return {
    source: "codex",
    sessionId: rollout.sessionId,
    cwd: rollout.cwd,
    transcriptPath: rollout.transcriptPath,
    firstUserText: rollout.firstUserText,
    latestUserText: rollout.firstUserText,
    latestAssistantText: rollout.latestAssistantText,
    titleHint: rollout.cwd ? basename(rollout.cwd) : undefined,
  };
}

async function readRollouts(): Promise<CodexRolloutInfo[]> {
  const files = await listRolloutFiles(getCodexSessionsPath());
  if (files.length === 0) {
    return [];
  }

  return (await Promise.all(files.map(parseRolloutFile))).filter(
    (it): it is CodexRolloutInfo => !!it,
  );
}

export async function resolveCodexFromRollout(
  lookup: CodexArtifactLookup,
): Promise<AdapterResult | undefined> {
  if (lookup.transcriptPath) {
    try {
      const rollout = await parseRolloutFile(lookup.transcriptPath);
      if (rollout) {
        return toAdapterResult(rollout);
      }
    } catch {
      // Fall through to broader lookup.
    }
  }

  const rollouts = await readRollouts();
  if (rollouts.length === 0) {
    return undefined;
  }

  if (lookup.sessionId) {
    const matched = rollouts.find((rollout) => rollout.sessionId === lookup.sessionId);
    if (matched) {
      return toAdapterResult(matched);
    }
  }

  if (lookup.cwd) {
    const matched = [...rollouts].reverse().find((rollout) => rollout.cwd === lookup.cwd);
    if (matched) {
      return toAdapterResult(matched);
    }
  }

  return undefined;
}

export async function resolveCodexSyncResult(
  lookup: CodexArtifactLookup,
): Promise<AdapterResult | undefined> {
  const entries = await readHistoryEntries();

  if (lookup.sessionId) {
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]!;
      if (getHistoryEntrySessionId(entry) === lookup.sessionId) {
        return parseCodex(entry);
      }
    }
  }

  const cwdRollout = await resolveCodexFromRollout(lookup);
  if (cwdRollout) {
    return cwdRollout;
  }

  if (entries.length > 0) {
    return parseCodex(entries.at(-1)!);
  }

  const latestRollout = await resolveCodexLatestRollout();
  if (latestRollout) {
    return latestRollout;
  }

  return undefined;
}

export async function resolveCodexLatestRollout(): Promise<AdapterResult | undefined> {
  const rollouts = await readRollouts();
  if (rollouts.length === 0) {
    return undefined;
  }

  return toAdapterResult(rollouts.at(-1)!);
}
