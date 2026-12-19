import { readFileSync } from "node:fs";

export const TIERS = ["fast", "balanced", "strong"] as const;
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Tier = typeof TIERS[number];
export type ThinkingLevel = typeof THINKING_LEVELS[number];
export interface ProviderEntry {
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  api?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  models?: Record<string, unknown>[];
}
export interface Target extends ProviderEntry { provider: string; model: string }
export type ClassifierTarget = Target;
export interface Config {
  classifier: ClassifierTarget;
  targets: Record<Tier, Target>;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
}

function object(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !keys.includes(key))) throw new Error(`${label} contains an unsupported field`);
  return result;
}

function identifier(text: unknown, label: string): string {
  if (typeof text !== "string" || !text.trim() || text !== text.trim() || text.length > 256 || /[\x00-\x1f\x7f]/.test(text)) {
    throw new Error(`${label} must be a nonempty identifier`);
  }
  return text;
}

const PROVIDER_KEYS = ["name", "baseUrl", "apiKey", "api", "headers", "authHeader", "models"] as const;

function target(value: unknown, label: string): Target {
  const result = object(value, ["provider", "model", ...PROVIDER_KEYS], label);
  const entry: Target = {
    provider: identifier(result.provider, `${label}.provider`),
    model: identifier(result.model, `${label}.model`),
  };
  for (const key of ["name", "apiKey"] as const) {
    const text = result[key];
    if (text === undefined) continue;
    if (typeof text !== "string" || !text.trim()) throw new Error(`${label}.${key} must be a nonempty string`);
    entry[key] = text;
  }
  if (result.api !== undefined) {
    if (typeof result.api !== "string" || !result.api.trim()) throw new Error(`${label}.api must be a nonempty string`);
    entry.api = result.api;
  }
  if (result.baseUrl !== undefined) {
    if (typeof result.baseUrl !== "string" || !/^https?:\/\/[^\s]+$/.test(result.baseUrl)) {
      throw new Error(`${label}.baseUrl must be an absolute HTTP(S) URL`);
    }
    entry.baseUrl = result.baseUrl;
  }
  if (result.authHeader !== undefined) {
    if (typeof result.authHeader !== "boolean") throw new Error(`${label}.authHeader must be a boolean`);
    entry.authHeader = result.authHeader;
  }
  if (result.headers !== undefined) {
    if (!result.headers || typeof result.headers !== "object" || Array.isArray(result.headers)) throw new Error(`${label}.headers must be an object`);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(result.headers)) {
      if (typeof value !== "string") throw new Error(`${label}.headers.${key} must be a string`);
      headers[key] = value;
    }
    entry.headers = headers;
  }
  if (result.models !== undefined) {
    if (!Array.isArray(result.models)) throw new Error(`${label}.models must be an array`);
    entry.models = result.models.map((model, index) => {
      if (!model || typeof model !== "object" || Array.isArray(model)) throw new Error(`${label}.models[${index}] must be an object`);
      identifier((model as Record<string, unknown>).id, `${label}.models[${index}].id`);
      return model as Record<string, unknown>;
    });
  }
  return entry;
}

export function parseConfig(value: unknown): Config {
  const config = object(value, ["classifier", "targets", "thinkingLevel", "timeoutMs"], "config");
  const targets = object(config.targets, TIERS, "targets");
  const thinkingLevel = config.thinkingLevel === undefined ? "medium" : config.thinkingLevel;
  if (!THINKING_LEVELS.includes(thinkingLevel as ThinkingLevel)) {
    throw new Error(`thinkingLevel must be one of: ${THINKING_LEVELS.join(", ")}`);
  }
  const timeoutMs = config.timeoutMs === undefined ? 3000 : config.timeoutMs;
  if (!Number.isInteger(timeoutMs) || (timeoutMs as number) < 100 || (timeoutMs as number) > 30_000) {
    throw new Error("timeoutMs must be an integer from 100 to 30000");
  }
  return {
    classifier: target(config.classifier, "classifier"),
    targets: {
      fast: target(targets.fast, "targets.fast"),
      balanced: target(targets.balanced, "targets.balanced"),
      strong: target(targets.strong, "targets.strong"),
    },
    thinkingLevel: thinkingLevel as ThinkingLevel,
    timeoutMs: timeoutMs as number,
  };
}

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
