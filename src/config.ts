import { readFileSync } from "node:fs";

export const TIERS = ["fast", "balanced", "strong"] as const;
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Tier = typeof TIERS[number];
export type ThinkingLevel = typeof THINKING_LEVELS[number];
export interface Target { provider: string; model: string }
export interface ClassifierTarget extends Target { baseUrl?: string }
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

function target(value: unknown, label: string, allowBaseUrl = false): Target | ClassifierTarget {
  const result = object(value, allowBaseUrl ? ["provider", "model", "baseUrl"] : ["provider", "model"], label);
  for (const key of ["provider", "model"]) {
    const text = result[key];
    if (typeof text !== "string" || !text.trim() || text !== text.trim() || text.length > 256 || /[\x00-\x1f\x7f]/.test(text)) {
      throw new Error(`${label}.${key} must be a nonempty model identifier`);
    }
  }
  if (allowBaseUrl && result.baseUrl !== undefined) {
    if (typeof result.baseUrl !== "string" || !/^https?:\/\/[^\s]+$/.test(result.baseUrl)) {
      throw new Error(`${label}.baseUrl must be an absolute HTTP(S) URL`);
    }
    return { provider: result.provider as string, model: result.model as string, baseUrl: result.baseUrl };
  }
  return { provider: result.provider as string, model: result.model as string };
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
    classifier: target(config.classifier, "classifier", true) as ClassifierTarget,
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
