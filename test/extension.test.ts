import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext, ExtensionVirtualModel, ModelRouteRequest, ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { Api, ClassifierResult, Model } from "@earendil-works/pi-ai";
import extension from "../src/extension.ts";
import type { RoutingState } from "../src/router.ts";

function config() {
  return {
    classifier: { provider: "classifier", model: "Julia-1" },
    targets: {
      fast: { provider: "test", model: "fast" },
      balanced: { provider: "test", model: "balanced" },
      strong: { provider: "test", model: "strong" },
    },
  };
}

function register(t: TestContext, value: unknown) {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-model-router-extension-"));
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
    rmSync(agentDir, { recursive: true, force: true });
  });
  const path = join(agentDir, "extensions", "pi-model-router");
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "config.json"), JSON.stringify(value));
  const providers = new Map<string, ProviderConfig>();
  let model: ExtensionVirtualModel<RoutingState> | undefined;
  extension({
    registerProvider: (provider: string, settings: ProviderConfig) => {
      assert.ok(!providers.has(provider), "Each provider should be registered only once");
      providers.set(provider, settings);
    },
    registerVirtualModel: (definition: ExtensionVirtualModel<RoutingState>) => { model = definition; },
  } as ExtensionAPI);
  assert.ok(model);
  return { providers, route: model.route };
}

function context(answer?: ClassifierResult) {
  const notices: unknown[][] = [];
  const statuses: unknown[][] = [];
  const ctx = {
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id, api: "openai-completions", input: ["text"] }),
      hasConfiguredAuth: () => true,
      findOfType: () => answer && ({ provider: "classifier", id: "Julia-1" }),
      getProviderAuthStatus: () => ({ configured: true }),
      classify: async () => answer,
    },
    ui: {
      notify: (...args: unknown[]) => notices.push(args),
      setStatus: (...args: unknown[]) => statuses.push(args),
    },
  } as unknown as ExtensionContext;
  const request: ModelRouteRequest<RoutingState> = {
    model: { provider: "task-router", id: "auto", api: "pi-virtual" } as Model<Api>,
    reason: "user", thinkingLevel: "high",
    messages: [{ role: "user", content: "SECRET_PROMPT", timestamp: 0 }],
  };
  return { ctx, request, notices, statuses };
}

test("extension merges provider settings in classifier/fast/balanced/strong order without erasing omitted fields", t => {
  const { providers } = register(t, {
    classifier: { provider: "shared", model: "Julia-1", baseUrl: "http://localhost:9931/v1", apiKey: "classifier-key" },
    targets: {
      fast: { provider: "shared", model: "fast", apiKey: "fast-key" },
      balanced: { provider: "shared", model: "balanced", baseUrl: "https://balanced.example/v1" },
      strong: { provider: "shared", model: "strong", apiKey: "strong-key", thinkingLevel: "high" },
    },
  });
  assert.deepEqual([...providers], [["shared", { baseUrl: "https://balanced.example/v1", apiKey: "strong-key" }]]);
});

test("extension skips entries without provider settings and keeps separate providers independent", t => {
  const value = config();
  const { providers } = register(t, {
    ...value,
    classifier: { ...value.classifier, apiKey: "$CLASSIFIER_KEY" },
    targets: {
      ...value.targets,
      fast: { ...value.targets.fast, baseUrl: "https://test.example/v1" },
    },
  });
  assert.deepEqual([...providers], [
    ["classifier", { baseUrl: undefined, apiKey: "$CLASSIFIER_KEY" }],
    ["test", { baseUrl: "https://test.example/v1", apiKey: undefined }],
  ]);
});

test("extension registers no provider overrides when all entries omit settings", t => {
  assert.equal(register(t, config()).providers.size, 0);
});

test("extension status reports successful classification only for new user turns", async t => {
  const { route } = register(t, config());
  const s = context({
    api: "typesafe-system-one", provider: "classifier", model: "Julia-1", timestamp: 0, stopReason: "stop",
    answers: { tier: { type: "choice", choice: "strong", confidence: 1, probabilities: { fast: 0, balanced: 0, strong: 1, unknown: 0 } } },
  });
  const routed = await route(s.request, s.ctx);
  assert.equal(routed.model.id, "strong");
  assert.deepEqual(s.statuses, [["task-router", "Julia: strong → test/strong"]]);
  assert.deepEqual(s.notices, []);
  await route({ ...s.request, reason: "continuation", state: routed.state }, s.ctx);
  await route({ ...s.request, reason: "retry", state: routed.state, failed: { model: routed.model, message: {} as never } }, s.ctx);
  await route({ ...s.request, reason: "direct" }, s.ctx);
  assert.equal(s.statuses.length, 1);
  assert.deepEqual(s.notices, []);
});

test("extension fallback emits a fixed warning and status without prompt or provider error text", async t => {
  const { route } = register(t, config());
  const s = context({ api: "typesafe-system-one", provider: "classifier", model: "Julia-1", timestamp: 0, stopReason: "error", errorMessage: "SECRET_PROVIDER_ERROR", answers: {} });
  const warnings: unknown[][] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => { warnings.push(args); });
  const routed = await route(s.request, s.ctx);
  const reason = "classifier failed or returned an ambiguous/invalid answer";
  assert.equal(routed.model.id, "balanced");
  assert.deepEqual(warnings, [[`[task-router] Using balanced: ${reason}`]]);
  assert.deepEqual(s.notices, [[`Model Router: using balanced — ${reason}`, "warning"]]);
  assert.deepEqual(s.statuses, [["task-router", `Julia: fallback (${reason}) → test/balanced`]]);
  assert.doesNotMatch(JSON.stringify([warnings, s.notices, s.statuses]), /SECRET/);
});

test("extension cancellation emits neither fallback warnings nor selection status", async t => {
  const { route } = register(t, config());
  const s = context();
  const warnings: unknown[][] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => { warnings.push(args); });
  const controller = new AbortController();
  controller.abort(new Error("User cancelled"));
  await assert.rejects(async () => route({ ...s.request, signal: controller.signal }, s.ctx), /User cancelled/);
  assert.deepEqual([warnings, s.notices, s.statuses], [[], [], []]);
});
