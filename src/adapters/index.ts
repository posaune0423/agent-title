/**
 * Adapter dispatch — routes a raw payload to the correct source-specific parser.
 *
 * @example
 *   import { parsePayload } from "./adapters/index.ts";
 *   const result = parsePayload("claude", jsonFromStdin);
 */

import type { AdapterResult, AgentSource } from "../core/types.ts";
import { parseClaude } from "./claude.ts";
import { parseCodex } from "./codex.ts";
import { parseCursor } from "./cursor.ts";

type AdapterFn = (raw: unknown) => AdapterResult;

const adapters: Record<AgentSource, AdapterFn> = {
  claude: parseClaude,
  codex: parseCodex,
  cursor: parseCursor,
};

/**
 * Parse a raw JSON payload using the adapter for the given source.
 *
 * @throws if the source is unknown or the adapter rejects the payload
 */
export function parsePayload(source: AgentSource, raw: unknown): AdapterResult {
  const adapter = adapters[source];
  if (!adapter) {
    throw new Error(`Unknown source: ${source}`);
  }
  return adapter(raw);
}

export { parseClaude } from "./claude.ts";
export { parseCodex } from "./codex.ts";
export { parseCursor } from "./cursor.ts";
