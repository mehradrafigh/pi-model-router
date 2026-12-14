# Pi Model Router

A standalone Pi extension registering **`task-router/auto`**. A configured Julia or Jev decision model chooses a **fast**, **balanced**, or **strong** physical model for each new user turn.

**No mid-turn switching:** tool continuations and retries remain on the chosen model. An unavailable target fails the turn rather than switching providers. The next user message gets a fresh classification.

## Requirements

- Pi 1.10 or newer with native virtual-model support.
- For development/test commands: Node.js 26 or newer.
- Three explicitly configured physical model targets with Pi credentials.
- Either a local Julia decision model exposed to Pi through llama.cpp, or an authenticated Jev classifier provider.

The extension does not start servers, download models, install dependencies, or modify Pi defaults.

## Setup

1. Configure your physical model providers through Pi's normal login or model configuration.
2. Copy the example to your **agent directory**, outside this source checkout:

   ```sh
   mkdir -p "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/pi-model-router"
   cp config.example.json "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/pi-model-router/config.json"
   chmod 600 "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/pi-model-router/config.json"
   ```

3. Replace every target placeholder with a real provider and model ID. Configure the classifier explicitly:
   - **Direct Jev:** the example uses `typesafe` / `jev-latest`; supply `TYPESAFE_API_KEY` to the Pi process.
   - **OpenRouter Jev:** use `openrouter` and the exact Jev model slug in Pi's catalog; authenticate OpenRouter normally.
   - **Local Julia:** set the classifier's `baseUrl` in `config.json` to your llama.cpp router URL (for example `http://127.0.0.1:9931/v1`), then use the classifier's exact provider and model IDs. Native Julia System One discovery needs llama.cpp 0.6.0 or newer. Do not assume the GGUF filename is the catalog ID.

   The classifier accepts an optional `baseUrl`; when present, the extension registers that URL with Pi for the configured provider. Credentials remain managed by Pi.

   To discover available classifiers with Pi's codemode tool:

   ```js
   const classifiers = await models.getAvailableOfType("classifier");
   return classifiers.map(m => ({ provider: m.provider, id: m.id, api: m.api }));
   ```

   For a local setup, select the Julia entry with the native `typesafe-system-one` API. The router never changes classifier backends automatically.

4. Start Pi with the extension explicitly, from this project directory:

   ```sh
   pi -e ./src/extension.ts --model task-router/auto
   ```

   For persistent installation, add the source extension's absolute path to your agent settings' `extensions` array, or install this directory as a Pi package. Then reload and select `task-router/auto` with `/model`. Do not copy the source checkout into the configuration-only directory above.

Missing or malformed configuration fails extension loading with the configuration path. Configuration is read at load time; reload after edits. CLI `--agent-dir` and `PI_CODING_AGENT_DIR` are handled by Pi's `getAgentDir()`.

## Routing rules

- **Fast:** simple questions, small edits, straightforward transformations.
- **Balanced:** ordinary features, bug fixes, reviews, and moderate reasoning.
- **Strong:** difficult debugging, architecture, and ambiguous or cross-cutting changes.
- **Fallback:** balanced for unknown/tied/invalid classifier answers, classifier failure, missing classifier, or timeout (default 3000 ms; configurable from 100 to 30000).
- **Cancellation:** aborts routing; never dispatches a fallback.
- **Continuations/retries:** reuse the branch-stored target. No escalation, downgrade, or provider failover.
- **Direct requests:** compaction summaries and other requests outside the agent loop use balanced without classification or changing branch routing state.

Targets must be configured physical models with credentials. Missing targets, virtual targets, and text-only targets when the transcript contains images fail closed; these errors do not select another tier. Target availability is checked when that target is selected, not at extension startup. Thinking level passes through and Pi clamps it to the physical model's capabilities. Pi handles streaming, context compaction, and physical-model accounting.

The footer shows Pi's selected and dispatched models. Fallback diagnostics contain only a fixed reason, never classifier inputs or provider error text.

## Privacy and limitations

The classifier receives up to **8000 UTF-8 bytes of the latest user text** and **2000 bytes of the preceding assistant text**, plus image-presence and thinking-level metadata. No system prompts, tool outputs, or image bytes are sent by this router. These text excerpts are **not secret-redacted**: with Jev, they leave your machine for the configured provider. The concrete chat model still receives Pi's normal conversation.

Probabilities are advisory and uncalibrated. Bounded evidence can miss important earlier context. The choice remains fixed until the next user message. Physical-model providers may still perform their own internal routing; this extension controls only Pi's selected catalog target.

## Development checks

```sh
npm run check       # Syntax validation, not a substitute for typechecking
npm test            # Offline routing and configuration tests
npm run test:pi     # Load in an already-installed Pi host; no inference calls
```

Pi supplies imports when loading the extension. For editor diagnostics, link your already-installed `pi-coding-agent`, `pi-ai`, and `@types/node` packages into local `node_modules`; no downloads are needed. `test:pi` resolves a locally linked host, or accepts `PI_PACKAGE_DIR` pointing to its installed package directory. The included `tsconfig` enables strict checking with those existing types.

No live test runs automatically. After supplying real configuration, manually try one task per tier and a multi-tool turn, verify Pi's footer and session dispatch records, then repeat with the other explicitly configured classifier backend.

## References

- [Pi virtual models](https://docs.pi.dev/latest/virtual-models)
- [Pi decision models](https://docs.pi.dev/latest/models#use-classifier-models)
- [Pi llama.cpp classification](https://docs.pi.dev/latest/llama-cpp#classification)
