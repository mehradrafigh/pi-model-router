import { readFileSync } from "node:fs";

/** Capability tiers the classifier can choose. */
export const TIERS = ["fast", "balanced", "strong"] as const;
/** Thinking levels accepted by Pi for a routed physical model. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Tier = typeof TIERS[number];
export type ThinkingLevel = typeof THINKING_LEVELS[number];

/** One configured routing destination and the credentials/endpoint needed to reach it. */
export interface Target {
  provider: string;
  model: string;
  /** Optional endpoint override registered with Pi for this provider. */
  baseUrl?: string;
  /** Optional literal key, $ENV_VAR reference, or !command understood by Pi. */
  apiKey?: string;
  /** Thinking level applied when this target is selected; overrides the request level. */
  thinkingLevel?: ThinkingLevel;
}

/** The classifier uses the same provider fields as a target, but not a thinking level. */
export type ClassifierTarget = Omit<Target, "thinkingLevel">;

/** Validated router configuration loaded from the extension config file. */
export interface Config {
  classifier: ClassifierTarget;
  targets: Record<Tier, Target>;
  timeoutMs: number;
}

/** Ensures a config section is a plain object containing only the allowed keys. */
function object(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !keys.includes(key))) throw new Error(`${label} contains an unsupported field`);
  return result;
}

/** Rejects empty, padded, oversized, or control-character model/provider identifiers. */
function identifier(text: unknown, label: string): string {
  if (typeof text !== "string" || !text.trim() || text !== text.trim() || text.length > 256 || /[\x00-\x1f\x7f]/.test(text)) {
    throw new Error(`${label} must be a nonempty identifier`);
  }
  return text;
}

/**
 * Validates one classifier or target entry. Targets may also set a thinking level;
 * the classifier intentionally rejects that field so it cannot be mistaken for a routed model.
 */
function target(value: unknown, label: string, allowThinkingLevel = false, allowEmptyApiKey = false): Target {
  const result = object(value, ["provider", "model", "baseUrl", "apiKey", ...(allowThinkingLevel ? ["thinkingLevel"] : [])], label);
  const entry: Target = {
    provider: identifier(result.provider, `${label}.provider`),
    model: identifier(result.model, `${label}.model`),
  };
  if (allowThinkingLevel && result.thinkingLevel !== undefined) {
    if (!THINKING_LEVELS.includes(result.thinkingLevel as ThinkingLevel)) {
      throw new Error(`${label}.thinkingLevel must be one of: ${THINKING_LEVELS.join(", ")}`);
    }
    entry.thinkingLevel = result.thinkingLevel as ThinkingLevel;
  }
  if (result.baseUrl !== undefined) {
    if (typeof result.baseUrl !== "string" || !/^https?:\/\/[^\s]+$/.test(result.baseUrl)) {
      throw new Error(`${label}.baseUrl must be an absolute HTTP(S) URL`);
    }
    entry.baseUrl = result.baseUrl;
  }
  if (result.apiKey !== undefined) {
    if (typeof result.apiKey !== "string" || (!result.apiKey.trim() && (!allowEmptyApiKey || result.apiKey.length > 0))) {
      throw new Error(`${label}.apiKey must be a ${allowEmptyApiKey ? "string" : "nonempty string"}`);
    }
    entry.apiKey = result.apiKey;
  }
  return entry;
}

/**
 * Validates the JSON config strictly. Unknown fields are rejected so typos and
 * unsupported provider options fail loudly instead of being silently ignored.
 */
export function parseConfig(value: unknown): Config {
  const config = object(value, ["classifier", "targets", "timeoutMs"], "config");
  const targets = object(config.targets, TIERS, "targets");
  const timeoutMs = config.timeoutMs === undefined ? 3000 : config.timeoutMs;
  if (!Number.isInteger(timeoutMs) || (timeoutMs as number) < 100 || (timeoutMs as number) > 30_000) {
    throw new Error("timeoutMs must be an integer from 100 to 30000");
  }
  return {
    classifier: target(config.classifier, "classifier", false, true),
    targets: {
      fast: target(targets.fast, "targets.fast", true),
      balanced: target(targets.balanced, "targets.balanced", true),
      strong: target(targets.strong, "targets.strong", true),
    },
    timeoutMs: timeoutMs as number,
  };
}

/**
 * Reads and validates the config file. Parse errors are intentionally hidden because
 * malformed JSON or validation messages could echo an apiKey into logs/UI.
 */
export function loadConfig(path: string): Config {
  try {
    return parseConfig(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    // Do not echo JSON parser errors: malformed configuration could contain secrets.
    const detail = missing ? "File missing; copy config.example.json here and set your model IDs." : "Invalid or unreadable configuration; check the example and field types.";
    throw new Error(`Task router config: ${path}. ${detail}`);
  }
}
