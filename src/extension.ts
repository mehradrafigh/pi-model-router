import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ProviderConfig } from "@earendil-works/pi-coding-agent";
import { THINKING_LEVELS, loadConfig } from "./config.ts";
import { createRouter, type RoutingState } from "./router.ts";

export default function (pi: ExtensionAPI) {
  const path = join(getAgentDir(), "extensions", "pi-model-router", "config.json");
  const config = loadConfig(path);
  const providerConfigs = new Map<string, ProviderConfig>();
  for (const entry of [config.classifier, ...Object.values(config.targets)]) {
    const { provider, model: _model, ...settings } = entry;
    if (Object.keys(settings).length === 0) continue;
    const previous = providerConfigs.get(provider);
    providerConfigs.set(provider, {
      ...previous,
      ...settings,
      api: (settings.api ?? previous?.api) as ProviderConfig["api"],
      models: (settings.models ?? previous?.models) as ProviderConfig["models"],
    });
  }
  for (const [provider, providerConfig] of providerConfigs) pi.registerProvider(provider, providerConfig);
  const route = createRouter(
    config,
    (reason, ctx) => {
      console.warn(`[task-router] Using balanced: ${reason}`);
      ctx.ui.notify(`Model Router: using balanced — ${reason}`, "warning");
    },
    (target, ctx, tier, fallbackReason) => ctx.ui.setStatus(
      "task-router",
      fallbackReason
        ? `Julia: fallback (${fallbackReason}) → ${target.provider}/${target.model}`
        : `Julia: ${tier} → ${target.provider}/${target.model}`,
    ),
  );
  pi.registerVirtualModel<RoutingState>({
    provider: "task-router",
    id: "auto",
    name: "Model Router",
    thinkingLevels: [...THINKING_LEVELS],
    route,
  });
}
