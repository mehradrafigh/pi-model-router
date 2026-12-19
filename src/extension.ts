import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { THINKING_LEVELS, loadConfig } from "./config.ts";
import { createRouter, type RoutingState } from "./router.ts";

/**
 * Registers the `task-router/auto` virtual model with Pi.
 *
 * Provider endpoint/key overrides from the classifier and targets are merged per provider ID
 * and registered at load time. Routing diagnostics are surfaced both in the status bar and as
 * a warning notification on fallback, so missing credentials or classifier failures are visible.
 */
export default function (pi: ExtensionAPI) {
  const path = join(getAgentDir(), "extensions", "pi-model-router", "config.json");
  const config = loadConfig(path);
  // Merge shared provider settings in classifier -> fast -> balanced -> strong order.
  // Later non-undefined values win, while omitted fields keep the earlier value.
  const providerConfigs = new Map<string, { baseUrl?: string; apiKey?: string }>();
  for (const { provider, baseUrl, apiKey } of [config.classifier, ...Object.values(config.targets)]) {
    if (baseUrl === undefined && apiKey === undefined) continue;
    const previous = providerConfigs.get(provider);
    providerConfigs.set(provider, {
      baseUrl: baseUrl ?? previous?.baseUrl,
      apiKey: apiKey ?? previous?.apiKey,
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
