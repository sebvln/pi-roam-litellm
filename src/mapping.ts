import type { Model } from "@earendil-works/pi-roam/v1";
import { thinkingLevelMap, type DiscoveredModel, type LiteLLMApi } from "./discover.ts";
export function toModel(
  root: string,
  entry: DiscoveredModel & { name?: string },
): Model<LiteLLMApi> {
  const { vision, efforts, vendor: _vendor, ...rest } = entry;
  return {
    ...rest,
    ...(entry.reasoning && efforts?.length
      ? { thinkingLevelMap: thinkingLevelMap(efforts) }
      : {}),
    name: entry.name ?? entry.id,
    provider: "litellm",
    input: vision ? ["text", "image"] : ["text"],
    baseUrl: entry.api === "anthropic-messages" ? root : root + "/v1",
  };
}
