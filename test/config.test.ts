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
  assert.deepEqual(parseConfig({ ...valid(), targets: { ...valid().targets, fast: { ...valid().targets.fast, thinkingLevel: "high" } } }).targets.fast, { provider: "p", model: "f", thinkingLevel: "high" });
  assert.deepEqual(parseConfig({ ...valid(), classifier: { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1" } }).classifier, { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1" });
});
test("accepts provider credentials on classifier and targets", () => {
  const config = parseConfig({ ...valid(),
    classifier: { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1", apiKey: "$LOCAL_KEY" },
    targets: {
      fast: { provider: "openrouter", model: "f", baseUrl: "https://openrouter.ai/api/v1", apiKey: "$OPENROUTER_API_KEY" },
      balanced: { provider: "custom", model: "b", baseUrl: "https://api.example.com/v1" },
      strong: { provider: "p", model: "s" },
    },
  });
  assert.deepEqual(config.classifier, { provider: "local", model: "Julia-1", baseUrl: "http://127.0.0.1:9931/v1", apiKey: "$LOCAL_KEY" });
  assert.deepEqual(config.targets.fast, { provider: "openrouter", model: "f", baseUrl: "https://openrouter.ai/api/v1", apiKey: "$OPENROUTER_API_KEY" });
  assert.deepEqual(config.targets.balanced, { provider: "custom", model: "b", baseUrl: "https://api.example.com/v1" });
  assert.deepEqual(config.targets.strong, { provider: "p", model: "s" });
});
test("accepts an empty classifier apiKey for providers without authentication", () => {
  assert.deepEqual(parseConfig({ ...valid(), classifier: { ...valid().classifier, apiKey: "" } }).classifier, { ...valid().classifier, apiKey: "" });
});
test("rejects invalid provider settings on entries", () => {
  assert.throws(() => parseConfig({ ...valid(), targets: { ...valid().targets, fast: { ...valid().targets.fast, apiKey: "" } } }));
  for (const settings of [
    { apiKey: " \t\n" }, { apiKey: null }, { apiKey: 1 },
    { baseUrl: "ftp://x" }, { baseUrl: "" }, { baseUrl: "https://" }, { baseUrl: "https://x y" }, { baseUrl: null }, { baseUrl: 1 },
    { api: "openai-completions" }, { models: {} },
    { headers: {} }, { authHeader: false }, { extra: true },
  ]) {
    assert.throws(() => parseConfig({ ...valid(), classifier: { provider: "local", model: "Julia-1", ...settings } }));
    assert.throws(() => parseConfig({ ...valid(), targets: { ...valid().targets, fast: { provider: "p", model: "f", ...settings } } }));
  }
});
test("rejects missing targets, unsupported fields, keys and invalid timeouts", () => {
  for (const value of [null, [], {}, { ...valid(), apiKey: "secret" }, { ...valid(), providers: { openrouter: { apiKey: "x" } } }, { ...valid(), thinkingLevel: "high" }, { ...valid(), targets: {} },
    { ...valid(), classifier: { provider: "p", model: "" } },
    { ...valid(), classifier: { provider: " p", model: "m" } },
    ...["", "turbo"].map(thinkingLevel => ({ ...valid(), targets: { ...valid().targets, fast: { ...valid().targets.fast, thinkingLevel } } })),
    ...["127.0.0.1:9931", "ftp://127.0.0.1:9931"].map(baseUrl => ({ ...valid(), classifier: { provider: "local", model: "Julia-1", baseUrl } })),
    ...[null, "3000", 99, 30001, 300.5].map(timeoutMs => ({ ...valid(), timeoutMs })),
  ]) assert.throws(() => parseConfig(value));
});
test("classifier rejects thinkingLevel even when it is valid for a target", () => {
  assert.throws(() => parseConfig({ ...valid(), classifier: { ...valid().classifier, thinkingLevel: "high" } }), /classifier contains an unsupported field/);
});
test("target thinkingLevel accepts every supported level and rejects non-string values", () => {
  for (const thinkingLevel of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
    assert.equal(parseConfig({ ...valid(), targets: { ...valid().targets, strong: { ...valid().targets.strong, thinkingLevel } } }).targets.strong.thinkingLevel, thinkingLevel);
  }
  for (const thinkingLevel of [null, 1, true, {}, " high "]) {
    assert.throws(() => parseConfig({ ...valid(), targets: { ...valid().targets, balanced: { ...valid().targets.balanced, thinkingLevel } } }), /targets.balanced.thinkingLevel must be one of/);
  }
});
test("undefined optional fields are omitted and nonblank credentials are preserved verbatim", () => {
  const parsed = parseConfig({ ...valid(),
    classifier: { ...valid().classifier, baseUrl: undefined, apiKey: undefined },
    targets: { ...valid().targets,
      fast: { ...valid().targets.fast, baseUrl: undefined, apiKey: undefined, thinkingLevel: undefined },
      balanced: { ...valid().targets.balanced, apiKey: " !credential-command " },
    },
  });
  assert.deepEqual(parsed.classifier, valid().classifier);
  assert.deepEqual(parsed.targets.fast, valid().targets.fast);
  assert.equal(parsed.targets.balanced.apiKey, " !credential-command ");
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
