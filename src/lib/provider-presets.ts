import { msg } from "@/i18n"

export interface ProviderSuggestedModel {
  id: string
  summary: string
}

export interface ProviderEndpointPreset {
  id: string
  label: string
  region: string
  baseUrl: string
  keyNote: string
  apiKeysUrl: string
  docsUrl: string
  modelsUrl: string
  internationalUrl: string
  chinaUrl: string
  suggestedModels: readonly ProviderSuggestedModel[]
}

export const QWENCLOUD_SINGAPORE_BASE_URL =
  "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1"

// Verified against https://docs.qwencloud.com/developer-guides/getting-started/introduction
// and https://www.qwencloud.com/models (Singapore / ap-southeast-1).
export const QWENCLOUD_SINGAPORE_PRESET: ProviderEndpointPreset = {
  id: "singapore",
  label: msg("Singapore"),
  region: "ap-southeast-1",
  baseUrl: QWENCLOUD_SINGAPORE_BASE_URL,
  keyNote: msg(
    "The Singapore preset uses a Singapore-issued QwenCloud API key. Keys from other QwenCloud regions require their matching regional endpoint."
  ),
  apiKeysUrl: "https://home.qwencloud.com/api-keys",
  docsUrl:
    "https://docs.qwencloud.com/developer-guides/getting-started/introduction",
  modelsUrl: "https://www.qwencloud.com/models",
  internationalUrl: "https://www.qwencloud.com/",
  chinaUrl: "https://www.qianwenai.com/",
  suggestedModels: [
    {
      id: "qwen4-max",
      summary: msg("Complex reasoning and coding"),
    },
    {
      id: "qwen3.7-plus",
      summary: msg("Balanced performance, speed, and cost"),
    },
    {
      id: "qwen3.8-flash",
      summary: msg("Fast and cost-effective"),
    },
  ],
}

const PROVIDER_ENDPOINT_PRESETS: Record<
  string,
  readonly ProviderEndpointPreset[]
> = {
  qwencloud: [QWENCLOUD_SINGAPORE_PRESET],
}

export function providerPresetsFor(
  providerID: string
): readonly ProviderEndpointPreset[] {
  return PROVIDER_ENDPOINT_PRESETS[providerID] ?? []
}

export function normalizeProviderBaseURL(url: string): string {
  return url.trim().replace(/\/+$/, "")
}
