import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent";
import type { Api, ClassifierResult, Message, Model } from "@earendil-works/pi-ai";
import { parseConfig, type Tier } from "../src/config.ts";
import { createRouter, routingEvidence, tierFromResult, type RoutingState } from "../src/router.ts";

const config = parseConfig({
  classifier: { provider: "local-test", model: "Julia-1" },
  targets: Object.fromEntries(["fast", "balanced", "strong"].map(tier => [tier, { provider: "test", model: tier }])),
  timeoutMs: 100,
});
function physical(id: string, input = ["text", "image"]): Model<Api> {
  return { provider: "test", id, api: "openai-completions", input } as Model<Api>;
}
function result(tier: Tier | "unknown"): ClassifierResult {
  return {
    api: "typesafe-system-one", provider: "local-test", model: "Julia-1", timestamp: 0, stopReason: "stop",
    answers: { tier: { type: "choice", choice: tier, confidence: 1,
      probabilities: Object.fromEntries(["fast", "balanced", "strong", "unknown"].map(label => [label, label === tier ? 1 : 0])),
    } },
  };
}
function request(overrides: Partial<ModelRouteRequest<RoutingState>> = {}): ModelRouteRequest<RoutingState> {
  return { model: { provider: "task-router", id: "auto", api: "pi-virtual" } as Model<Api>, thinkingLevel: "high", reason: "user", messages: [{ role: "user", content: "Fix the bug", timestamp: 0 }], ...overrides };
}
function setup(classify: ExtensionContext["modelRegistry"]["classify"] = async () => result("fast")) {
  let calls = 0;
  const models = new Map(["fast", "balanced", "strong"].map(tier => [tier, physical(tier)]));
  const ctx = { modelRegistry: {
    find: (provider: string, id: string) => provider === "test" ? models.get(id) : undefined,
    hasConfiguredAuth: () => true,
    findOfType: () => ({ provider: "local-test", id: "Julia-1" }),
    getProviderAuthStatus: () => ({ configured: true }),
    classify: (...args: Parameters<typeof classify>) => { calls++; return classify(...args); },
  } } as unknown as ExtensionContext;
  const notices: string[] = [];
  return { ctx, models, notices, calls: () => calls, route: createRouter(config, reason => notices.push(reason)) };
}

for (const tier of ["fast", "balanced", "strong"] as const) {
  test(`routes ${tier} tasks to the configured physical model`, async () => {
    const s = setup(async () => result(tier));
    const routed = await s.route(request(), s.ctx);
    assert.equal(routed.model.id, tier);
    assert.equal(routed.thinkingLevel, "high");
    assert.deepEqual(routed.state, { provider: "test", model: tier, tier, thinkingLevel: "high" });
    assert.equal(s.calls(), 1);
  });
}

test("target credentials are not persisted in routing state", async () => {
  const secureConfig = parseConfig({
    classifier: { provider: "local-test", model: "Julia-1" },
    targets: {
      fast: { provider: "test", model: "fast", apiKey: "SECRET_KEY" },
      balanced: { provider: "test", model: "balanced", apiKey: "SECRET_KEY" },
      strong: { provider: "test", model: "strong", apiKey: "SECRET_KEY" },
    },
  });
  const s = setup();
  const routed = await createRouter(secureConfig)(request(), s.ctx);
  assert.deepEqual(routed.state, { provider: "test", model: "fast", tier: "fast", thinkingLevel: "high" });
  assert.doesNotMatch(JSON.stringify(routed.state), /SECRET_KEY/);
});
test("reports the selected target for new user turns", async () => {
  const s = setup();
  const selected: string[] = [];
  const route = createRouter(config, undefined, target => selected.push(`${target.provider}/${target.model}`));
  await route(request(), s.ctx);
  await route(request({ reason: "continuation", state: { ...config.targets.fast, tier: "fast", thinkingLevel: "high" } }), s.ctx);
  assert.deepEqual(selected, ["test/fast"]);
});

test("reports why a classifier fallback selected balanced", async () => {
  const s = setup(async () => ({ stopReason: "stop", answers: {} }) as ClassifierResult);
  const decisions: string[] = [];
  const route = createRouter(config, undefined, (_target, _ctx, tier, reason) => decisions.push(`${tier}:${reason}`));
  await route(request(), s.ctx);
  assert.deepEqual(decisions, ["balanced:classifier failed or returned an ambiguous/invalid answer"]);
});

test("unknown and invalid classifier responses fall back to balanced", async () => {
  const invalid = [result("unknown"), { ...result("fast"), stopReason: "error" }, { stopReason: "stop", answers: {} }];
  for (const answer of invalid) {
    const s = setup(async () => answer as ClassifierResult);
    assert.equal((await s.route(request(), s.ctx)).model.id, "balanced");
    assert.equal(s.notices.length, 1);
    assert.doesNotMatch(s.notices[0], /Fix the bug/);
  }
});

test("ties, invalid probabilities, and unsolicited model IDs are rejected", () => {
  for (const probabilities of [
    { fast: 0.5, balanced: 0.5, strong: 0, unknown: 0 },
    { fast: 2, balanced: 0, strong: 0, unknown: 0 },
    { fast: 0.8, balanced: 0, strong: 0, unknown: 0 },
    { fast: NaN, balanced: 0, strong: 0, unknown: 0 },
    { fast: 1, balanced: 0, strong: 0 },
    { fast: 1, balanced: 0, strong: 0, unknown: 0, attacker: 1 },
  ]) {
    const answer = result("fast");
    (answer.answers.tier as { probabilities: unknown }).probabilities = probabilities;
    assert.equal(tierFromResult(answer), undefined);
  }
});

test("classifier without configured credentials falls back with a clear reason", async () => {
  const s = setup();
  s.ctx.modelRegistry.getProviderAuthStatus = () => ({ configured: false });
  assert.equal((await s.route(request(), s.ctx)).model.id, "balanced");
  assert.match(s.notices[0], /classifier has no configured credentials/);
  assert.equal(s.calls(), 0);
});

test("unavailable classifier uses balanced without another backend", async () => {
  const s = setup();
  s.ctx.modelRegistry.findOfType = () => undefined;
  assert.equal((await s.route(request(), s.ctx)).model.id, "balanced");
  assert.equal(s.calls(), 0);
});

test("classifier exceptions fall back without exposing provider errors", async () => {
  const s = setup(async () => { throw new Error("secret-test-key"); });
  assert.equal((await s.route(request(), s.ctx)).model.id, "balanced");
  assert.doesNotMatch(s.notices.join(""), /secret-test-key/);
});

test("timeout bounds routing even when the classifier ignores cancellation", async () => {
  let signal: AbortSignal | undefined;
  const s = setup(async (_model, _context, options) => {
    signal = options?.signal;
    return new Promise<ClassifierResult>(() => {});
  });
  assert.equal((await s.route(request(), s.ctx)).model.id, "balanced");
  assert.equal(signal?.aborted, true);
  assert.match(s.notices[0], /timed out/);
});

test("cancellation propagates without dispatching balanced", async () => {
  const controller = new AbortController();
  const s = setup(async (_model, _context, options) => {
    assert.ok(options?.signal);
    controller.abort(new Error("User cancelled"));
    return result("fast");
  });
  await assert.rejects(s.route(request({ signal: controller.signal }), s.ctx), /User cancelled/);
  assert.equal(s.notices.length, 0);
  const before = setup();
  await assert.rejects(before.route(request({ signal: controller.signal }), before.ctx), /User cancelled/);
  assert.equal(before.calls(), 0);
});

test("continuations keep branch state, even after a direct balanced response", async () => {
  const s = setup();
  const first = await s.route(request(), s.ctx);
  const followup = await s.route(request({ reason: "continuation", state: first.state, previous: { model: physical("balanced"), thinkingLevel: "low" } }), s.ctx);
  assert.equal(followup.model.id, "fast");
  assert.equal(followup.thinkingLevel, "high");
  assert.strictEqual(followup.state, first.state);
  assert.equal(s.calls(), 1);
});

test("retries remain on the failed model; unavailable models do not fail over", async () => {
  const s = setup();
  const first = await s.route(request(), s.ctx);
  const retry = request({ reason: "retry", state: first.state, failed: { model: first.model, thinkingLevel: "high", message: { errorMessage: "overloaded" } as never } });
  assert.equal((await s.route(retry, s.ctx)).model.id, "fast");
  s.models.delete("fast");
  await assert.rejects(s.route(retry, s.ctx), /not a physical model/);
  assert.equal(s.calls(), 1);
});

test("routing failures and contradictory retry state fail closed", async () => {
  const s = setup();
  const state: RoutingState = { ...config.targets.fast, tier: "fast", thinkingLevel: "high" };
  await assert.rejects(s.route(request({ reason: "retry", state, previous: { model: physical("balanced") } }), s.ctx), /failed routing decision/);
  await assert.rejects(s.route(request({ reason: "retry", state, failed: { model: physical("strong"), message: {} as never } }), s.ctx), /refuses to change/);
  await assert.rejects(s.route(request({ reason: "continuation", previous: { model: physical("unlisted") } }), s.ctx), /no allowed/);
  assert.equal(s.calls(), 0);
});

test("continuations without state can keep an allowlisted previous model", async () => {
  const s = setup();
  const routed = await s.route(request({ reason: "continuation", previous: { model: physical("strong"), thinkingLevel: "low" } }), s.ctx);
  assert.equal(routed.model.id, "strong");
  assert.equal(routed.thinkingLevel, "low");
  assert.equal(s.calls(), 0);
});

test("retries without state prefer the failed model and thinking level over the previous route", async () => {
  const s = setup();
  const routed = await s.route(request({
    reason: "retry", thinkingLevel: "max",
    failed: { model: physical("strong"), thinkingLevel: "off", message: {} as never },
    previous: { model: physical("fast"), thinkingLevel: "high" },
  }), s.ctx);
  assert.equal(routed.model.id, "strong");
  assert.equal(routed.thinkingLevel, "off");
  assert.equal(routed.state, undefined);
  assert.equal(s.calls(), 0);
});

test("continuations without sticky thinking use the request level or medium, not target defaults", async () => {
  const s = setup();
  const perTarget = { ...config, targets: { ...config.targets, strong: { ...config.targets.strong, thinkingLevel: "max" as const } } };
  const route = createRouter(perTarget);
  for (const thinkingLevel of ["low", undefined] as const) {
    const routed = await route(request({ reason: "continuation", thinkingLevel, previous: { model: physical("strong") } }), s.ctx);
    assert.equal(routed.thinkingLevel, thinkingLevel ?? "medium");
    assert.equal(routed.state, undefined);
  }
  await assert.rejects(route(request({ reason: "continuation" }), s.ctx), /no allowed/);
  assert.equal(s.calls(), 0);
});

test("direct and sticky requests honor cancellation before resolving any target", async () => {
  const s = setup();
  s.ctx.modelRegistry.find = () => { throw new Error("Should not resolve"); };
  const controller = new AbortController();
  controller.abort(new Error("User cancelled"));
  for (const reason of ["direct", "continuation", "retry"] as const) {
    await assert.rejects(s.route(request({ reason, signal: controller.signal }), s.ctx), /User cancelled/);
  }
  assert.equal(s.calls(), 0);
  assert.deepEqual(s.notices, []);
});

test("new user turns reclassify independently of existing branch state", async () => {
  const s = setup(async () => result(s.calls() === 1 ? "fast" : "strong"));
  const first = await s.route(request(), s.ctx);
  const second = await s.route(request({ state: first.state, previous: { model: first.model } }), s.ctx);
  assert.equal(second.model.id, "strong");
  assert.equal(s.calls(), 2);
});

test("per-target thinking level overrides the request thinking level", async () => {
  const perTarget = parseConfig({
    classifier: { provider: "local-test", model: "Julia-1" },
    targets: {
      fast: { provider: "test", model: "fast", thinkingLevel: "low" },
      balanced: { provider: "test", model: "balanced", thinkingLevel: "medium" },
      strong: { provider: "test", model: "strong", thinkingLevel: "high" },
    },
  });
  const s = setup();
  const routed = await createRouter(perTarget)(request({ thinkingLevel: "max" }), s.ctx);
  assert.equal(routed.thinkingLevel, "low");
  assert.equal(routed.state?.thinkingLevel, "low");
  const direct = await createRouter(perTarget)(request({ reason: "direct", thinkingLevel: "max" }), s.ctx);
  assert.equal(direct.thinkingLevel, "medium");
});

test("configured thinking level is used when the request does not provide one", async () => {
  const s = setup();
  const routed = await s.route(request({ thinkingLevel: undefined }), s.ctx);
  assert.equal(routed.thinkingLevel, "medium");
  assert.equal(routed.state?.thinkingLevel, "medium");
});

test("direct requests use balanced without classifying or changing state", async () => {
  const s = setup();
  const routed = await s.route(request({ reason: "direct" }), s.ctx);
  assert.equal(routed.model.id, "balanced");
  assert.equal(routed.state, undefined);
  assert.equal(s.calls(), 0);
});

test("missing credentials, virtual targets, and incompatible images fail closed", async () => {
  const s = setup();
  s.ctx.modelRegistry.hasConfiguredAuth = () => false;
  await assert.rejects(s.route(request(), s.ctx), /no configured credentials/);
  s.ctx.modelRegistry.hasConfiguredAuth = () => true;
  s.models.set("fast", { ...physical("fast"), api: "pi-virtual" } as Model<Api>);
  await assert.rejects(s.route(request(), s.ctx), /not a physical model/);
  s.models.set("fast", physical("fast", ["text"]));
  const images: Message[] = [{ role: "user", content: [{ type: "image", data: "not-sent-to-classifier", mimeType: "image/png" }], timestamp: 0 }];
  await assert.rejects(s.route(request({ messages: images }), s.ctx), /does not support images/);
});

test("routing evidence is UTF-8 bounded and excludes tools and image bytes", () => {
  const evidence = routingEvidence(request({ messages: [
    { role: "assistant", content: [{ type: "text", text: "previous ".repeat(1000) }], timestamp: 0 } as Message,
    { role: "toolResult", toolName: "bash", content: [{ type: "text", text: "SECRET_TOOL_LOG" }], timestamp: 0 } as Message,
    { role: "user", content: [{ type: "text", text: "😀".repeat(4000) }, { type: "image", data: "SECRET_IMAGE", mimeType: "image/png" }], timestamp: 0 },
  ] }));
  assert.equal(Buffer.byteLength(evidence.prompt), 8000);
  assert.ok(Buffer.byteLength(evidence.previousAssistant) <= 2000);
  assert.equal(evidence.hasImages, true);
  assert.doesNotMatch(JSON.stringify(evidence), /SECRET|�/);
});
