import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

// Use an existing Pi host; never download or install it for tests.
const host = process.env.PI_PACKAGE_DIR
  ? pathToFileURL(join(process.env.PI_PACKAGE_DIR, "dist/index.js")).href
  : import.meta.resolve("@earendil-works/pi-coding-agent");
const { discoverAndLoadExtensions, ModelRuntime, ModelRegistry } = await import(host);
const root = fileURLToPath(new URL("../", import.meta.url));
const agentDir = await mkdtemp(join(tmpdir(), "pi-model-router-loader-"));
const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
try {
  const path = join(agentDir, "extensions", "pi-model-router");
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "config.json"), await readFile(join(root, "config.example.json")));
  const loaded = await discoverAndLoadExtensions([join(root, "src/extension.ts")], root, agentDir);
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.extensions.length, 1);
  const registrations = loaded.runtime.pendingVirtualModelRegistrations;
  assert.equal(registrations.length, 1);
  assert.equal(loaded.runtime.pendingProviderRegistrations.length, 1);
  const classifier = loaded.runtime.pendingProviderRegistrations.find((r: { name: string }) => r.name === "llama.cpp");
  assert.equal(classifier?.config.baseUrl, "http://127.0.0.1:9931/v1");
  assert.equal(classifier?.config.apiKey, "");
  const model = registrations[0].definition;
  assert.equal(model.provider, "task-router");
  assert.equal(model.id, "auto");
  assert.equal(typeof model.route, "function");
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"), modelsPath: null,
    modelsStorePath: join(agentDir, "models-cache.json"),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  runtime.registerProvider("openrouter", {
    api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", apiKey: "synthetic-test-key",
    models: [{ id: "YOUR_BALANCED_MODEL", reasoning: false, input: ["text", "image"], contextWindow: 32000, maxTokens: 4000 }],
  });
  // SAFETY: routing accesses only modelRegistry, supplied here by the actual Pi runtime.
  loaded.runtime.createContext = () => ({ modelRegistry: new ModelRegistry(runtime) }) as ExtensionContext;
  runtime.registerVirtualModel(model);
  const selected = runtime.getModel("task-router", "auto");
  assert.ok(selected, "Virtual model must appear in Pi's selectable catalog");
  assert.equal(selected.api, "pi-virtual");
  const routed = await runtime.resolveModel(selected, [], { thinkingLevel: "high", reason: "direct" });
  assert.equal(routed.model.id, "YOUR_BALANCED_MODEL");
  assert.equal(routed.model.api, "openai-completions");
  assert.equal(routed.thinkingLevel, "off", "Pi clamps thinking to the physical model");
  console.log("Pi loading, selectable virtual-model registration, and native physical-route resolution passed (no API calls).");
} finally {
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  await rm(agentDir, { recursive: true, force: true });
}
