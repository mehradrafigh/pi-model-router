import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { THINKING_LEVELS, loadConfig } from "./config.ts";
import { createRouter, type RoutingState } from "./router.ts";

export default function (pi: ExtensionAPI) {
  const path = join(getAgentDir(), "extensions", "pi-model-router", "config.json");
  const config = loadConfig(path);
  if (config.classifier.baseUrl) {
    pi.registerProvider(config.classifier.provider, { baseUrl: config.classifier.baseUrl });
  }
  const route = createRouter(
    config,
    reason => console.warn(`[task-router] Using balanced: ${reason}`),
    (target, ctx) => ctx.ui.setStatus("task-router", `selected: ${target.provider}/${target.model}`),
  );
  pi.registerVirtualModel<RoutingState>({
    provider: "task-router",
    id: "auto",
    name: "Task Router (Julia / Jev)",
    thinkingLevels: [...THINKING_LEVELS],
    route,
  });
}
