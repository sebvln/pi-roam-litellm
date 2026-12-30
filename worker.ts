import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import {
  anthropicMessagesApi,
  lazyStream,
  openAICompletionsApi,
  openAIResponsesApi,
  type ProviderStreams,
  type StreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { Gateway, typeId } from "./contract.ts";

function noRedirects<O extends StreamOptions>(options: O | undefined) {
  const fetchRequest = options?.fetch ?? globalThis.fetch;
  return {
    ...options,
    // Fetch can forward Anthropic's x-api-key even to a different origin.
    fetch: (input, init) => fetchRequest(input, { ...init, redirect: "error" }),
  } satisfies StreamOptions;
}

async function* withoutKey(
  stream: ReturnType<ProviderStreams["stream"]>,
  key: string | undefined,
) {
  for await (const event of stream) {
    if (event.type !== "error" || !key || event.error.errorMessage === undefined) {
      yield event;
      continue;
    }
    const errorMessage = key.length < 4
      ? "LiteLLM request failed. The proxy response may contain the key."
      : event.error.errorMessage.replaceAll(key, "[redacted]");
    yield { ...event, error: { ...event.error, errorMessage } };
  }
}

export function provider(): Provider {
  const streams = new Map<string, ProviderStreams>([
    ["anthropic-messages", anthropicMessagesApi()],
    ["openai-completions", openAICompletionsApi()],
    ["openai-responses", openAIResponsesApi()],
  ]);
  return {
    id: typeId,
    name: "LiteLLM",
    auth: { apiKey: { name: "API key", resolve: async () => undefined } },
    chatApis: [...streams.keys()],
    getModels: () => [],
    stream: (model, context, options) =>
      lazyStream(model, async () => withoutKey(
        streams.get(model.api)!.stream(model, context, noRedirects(options)),
        options?.apiKey,
      ), undefined, options?.signal),
    streamSimple: (model, context, options) =>
      lazyStream(model, async () => withoutKey(
        streams.get(model.api)!.streamSimple(model, context, noRedirects(options)),
        options?.apiKey,
      ), undefined, options?.signal),
  };
}
export default defineFacet((_host, self) => {
  thingHarness(self, Gateway);
  self.contribute(ModelProviderCode, [
    { kind: Gateway.name, load: async () => provider() },
  ]);
});
