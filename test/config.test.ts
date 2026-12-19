import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig, parseConfig } from "../src/config.ts";

function valid() {
  return {
    classifier: { provider: "typesafe", model: "jev-latest" },
    targets: { fast: { provider: "p", model: "f" }, balanced: { provider: "p", model: "b" }, strong: { provider: "p", model: "s" } },
  };
}
test("accepts explicit local and API classifier identifiers", () => {
  assert.equal(parseConfig(valid()).timeoutMs, 3000);
  assert.equal(parseConfig(valid()).thinkingLevel, "medium");
  assert.equal(parseConfig({ ...valid(), thinkingLevel: "high" }).thinkingLevel, "high");
  assert.deepEqual(parseConfig({ ...valid(), classifier: { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1" } }).classifier, { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1" });
});
test("accepts provider credentials and model definitions on classifier and targets", () => {
  const config = parseConfig({ ...valid(),
    classifier: { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1", apiKey: "$LOCAL_KEY" },
    targets: {
      fast: { provider: "openrouter", model: "f", baseUrl: "https://openrouter.ai/api/v1", apiKey: "$OPENROUTER_API_KEY", models: [{ id: "some/model" }] },
      balanced: { provider: "custom", model: "b", api: "openai-completions", authHeader: false, headers: { "X-Test": "1" } },
      strong: { provider: "p", model: "s" },
    },
  });
  assert.deepEqual(config.classifier, { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1", apiKey: "$LOCAL_KEY" });
  assert.deepEqual(config.targets.fast, { provider: "openrouter", model: "f", baseUrl: "https://openrouter.ai/api/v1", apiKey: "$OPENROUTER_API_KEY", models: [{ id: "some/model" }] });
  assert.deepEqual(config.targets.balanced, { provider: "custom", model: "b", api: "openai-completions", authHeader: false, headers: { "X-Test": "1" } });
  assert.deepEqual(config.targets.strong, { provider: "p", model: "s" });
});
test("rejects invalid provider settings on entries", () => {
  for (const settings of [
    { apiKey: "" }, { baseUrl: "ftp://x" }, { apiKey: 1 }, { headers: [] }, { headers: { a: 1 } },
    { authHeader: "yes" }, { models: {} }, { models: [{}] }, { extra: true },
  ]) {
    assert.throws(() => parseConfig({ ...valid(), classifier: { provider: "local", model: "Julia-1", ...settings } }));
    assert.throws(() => parseConfig({ ...valid(), targets: { ...valid().targets, fast: { provider: "p", model: "f", ...settings } } }));
  }
});
test("rejects missing targets, unsupported fields, keys and invalid timeouts", () => {
  for (const value of [null, [], {}, { ...valid(), apiKey: "secret" }, { ...valid(), providers: { openrouter: { apiKey: "x" } } }, { ...valid(), targets: {} },
    { ...valid(), classifier: { provider: "p", model: "" } },
    { ...valid(), classifier: { provider: " p", model: "m" } },
    ...["", "turbo"].map(thinkingLevel => ({ ...valid(), thinkingLevel })),
    ...["127.0.0.1:9931", "ftp://127.0.0.1:9931"].map(baseUrl => ({ ...valid(), classifier: { provider: "local", model: "Julia-1", baseUrl } })),
    ...[null, "3000", 99, 30001, 300.5].map(timeoutMs => ({ ...valid(), timeoutMs })),
  ]) assert.throws(() => parseConfig(value));
});
test("missing or malformed config errors identify the path without leaking contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-model-router-config-"));
  const path = join(dir, "config.json");
  try {
    assert.throws(() => loadConfig(path), error => error instanceof Error && error.message.includes(path) && error.message.includes("File missing"));
    writeFileSync(path, '{"apiKey":"SECRET_CONFIG_KEY"');
    assert.throws(() => loadConfig(path), error => error instanceof Error && error.message.includes(path) && !error.message.includes("SECRET_CONFIG_KEY"));
    writeFileSync(path, JSON.stringify(valid()));
    assert.equal(loadConfig(path).targets.fast.model, "f");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
