# LiteLLM

LiteLLM integration for Pi Roam 1.12.0: a native model provider, not a Pi CLI extension.

## Connect

1. Install this folder as a local plugin by its absolute path. Apply the plugin or restart Pi Roam if prompted.
2. Add **LiteLLM** under model providers in the intended workspace. Enter the trusted proxy root (HTTPS, or HTTP on loopback). A trailing /v1 is optional.
3. Open the provider's Settings, verify the displayed endpoint, enter a virtual key and select **Connect and load models**. The key goes into Pi Secrets, not the creation input. Use a separate provider for another URL.
4. Choose a discovered model in a session. Refresh the list from Settings after gateway changes.

### Language

LiteLLM follows your Pi Roam **Language** setting. Its provider UI and messages are available in English, French, German (including Austrian and Swiss variants), Italian, Polish, Spanish, Portuguese, Dutch, and Bulgarian. Regional locales use their base language where available, then English; numbers, prices, and dates use your active locale. Built-in Pi Roam controls keep their own translations, and model IDs, aliases, endpoints, and keys are unchanged.

## Behavior and limits

- Uses /model/info first. Falls back to /v1/models on 401, 403, 404 or empty chat results. Fallback models use Chat Completions, default limits and zero estimated cost; this does not mean requests are free.
- Uses the gateway's reported catalog, not an independent authorization check. Restrict key permissions and catalog visibility at the proxy. Use only a trusted gateway. A shared provider makes its models usable by eligible agents in its scope.
- Discovery runs on the Pi server; inference runs on the worker. Both need network access to the configured endpoint; localhost can refer to different machines. Requests do not follow redirects.
- A failed or empty refresh retains the previous catalog. While the provider is active, stale catalogs refresh automatically (6 hours by default, configurable from 15 minutes to 24 hours or manual only). The latest successful refresh stores the added and removed IDs alongside the catalog. Failures back off from one minute to an hour. No MCP integration yet.
- The native picker offers each model’s supported thinking levels. For reasoning models, `/model_group/info` can supply `supported_reasoning_efforts`: `none` appears as Off, and unlisted levels are unavailable. Pi Roam and the worker use the same model definition; the SDK defaults apply when effort metadata is missing. Refresh once after upgrading to pick up current gateway metadata.
- Settings → Models lists the gateway’s reported limits, input types, API and prices. `max_input_tokens` sets the context window; `max_output_tokens` (or legacy `max_tokens`) sets the output cap, bounded by the context window.
- The provider administrator can view **user** spend in Settings, not a single key or team limit. Queries /v2/user/info (fallback /user/info on 403 or 404) only in the provider settings, every minute while mounted and on demand, with warnings at 80% and 95%. The chat footer retains Pi Roam’s native session statistics. A refusal stops automatic polling until retry or reopening. Only spend, cap and an optional reset date are returned; none are persisted.

## Model preferences

In Settings → Models, filter by upstream provider (refresh once after upgrading), visibility or alias/route. Regex search supports simple patterns without groups or braces and at most two quantifiers. Show or hide matching routes in bulk, or expand a model to change just that route. Filtering alone never changes availability.

Administrators can change the display name, context and output limits, vision, reasoning, and input/output estimates (USD per million tokens). Blank overrides track the gateway. When editing numbers, leave out thousands separators and use the decimal separator shown in the form. Output is always capped at context. These local changes do not increase actual server limits or change billing. The model ID, API and endpoint stay unchanged. Reset restores the discovered settings without unhiding a model.

Preferences apply to all sessions using this provider, not just the current user. They persist by route ID across restart, refresh, key rotation and routes disappearing and returning. Hiding a route removes it from the picker and definition lookup and can leave an existing session without a model. It is not access control: enforce permissions on LiteLLM.

## Development

Use Node 26.15.1 or later (the official contract kit needs `node:test`'s `getTestContext`). The matching Pi Roam SDK and pi-ai 1.12.0 are published on npm.

```sh
npm ci --ignore-scripts
npm run check
npm test
pi-roam plugin check . --json
```

Use the Pi Roam 1.12.0 CLI for the plugin check. Tests use loopback only, an isolated Pi server, its temporary vault and synthetic keys. Tests inspect HTTP payloads and simulate streamed tool calls; no live proxy or inference is needed.

To include the native Settings browser test, use an installed Chromium:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium npm test
```

Discovery and fixtures adapted from [Artefactory/pi-litellm](https://github.com/artefactory/pi-litellm) at 443cc71, with reasoning support from ef83fff and account parsing from a581b28 (MIT, see LICENSE).
