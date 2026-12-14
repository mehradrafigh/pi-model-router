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
test("rejects missing targets, unsupported fields, keys and invalid timeouts", () => {
  for (const value of [null, [], {}, { ...valid(), apiKey: "secret" }, { ...valid(), targets: {} },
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
