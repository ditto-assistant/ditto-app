import { describe, expect, it } from "vitest"
import {
  normalizeProviderBaseURL,
  providerPresetsFor,
  QWENCLOUD_SINGAPORE_BASE_URL,
  QWENCLOUD_SINGAPORE_PRESET,
} from "./provider-presets"

describe("provider-presets", () => {
  it("exposes the verified QwenCloud Singapore BYOK preset", () => {
    const presets = providerPresetsFor("qwencloud")
    expect(presets).toHaveLength(1)
    expect(presets[0]).toEqual(QWENCLOUD_SINGAPORE_PRESET)
    expect(presets[0].region).toBe("ap-southeast-1")
    expect(presets[0].baseUrl).toBe(
      "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1"
    )
    expect(QWENCLOUD_SINGAPORE_BASE_URL).toBe(presets[0].baseUrl)
    expect(presets[0].apiKeysUrl).toBe("https://home.qwencloud.com/api-keys")
    expect(presets[0].docsUrl).toBe(
      "https://docs.qwencloud.com/developer-guides/getting-started/introduction"
    )
    expect(presets[0].modelsUrl).toBe("https://www.qwencloud.com/models")
    expect(presets[0].internationalUrl).toBe("https://www.qwencloud.com/")
    expect(presets[0].chinaUrl).toBe("https://www.qianwenai.com/")
    expect(presets[0].keyNote).toContain("Singapore-issued QwenCloud API key")
    expect(presets[0].suggestedModels.map((model) => model.id)).toEqual([
      "qwen4-max",
      "qwen3.7-plus",
      "qwen3.8-flash",
    ])
  })

  it("leaves existing providers without presets", () => {
    for (const providerID of [
      "openrouter",
      "openai",
      "claude",
      "anthropic",
      "google-ai",
      "gm",
      "chutes",
      "engy",
      "instant",
      "custom_openai",
    ]) {
      expect(providerPresetsFor(providerID)).toEqual([])
    }
  })

  it("normalizes trailing slashes and surrounding whitespace", () => {
    expect(
      normalizeProviderBaseURL(`  ${QWENCLOUD_SINGAPORE_BASE_URL}/// `)
    ).toBe(QWENCLOUD_SINGAPORE_BASE_URL)
  })
})
