import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { Vendor } from "@/types/llm"
import { getModelIcon, VENDOR_COLORS } from "./vendor-utils"

// ---------------------------------------------------------------------------
// VENDOR_COLORS
// ---------------------------------------------------------------------------

describe("VENDOR_COLORS", () => {
  const allVendors: Vendor[] = [
    "google",
    "openai",
    "anthropic",
    "mistral",
    "meta",
    "cerebras",
    "xai",
    "moonshotai",
    "qwen",
    "qwencloud",
    "deepseek",
    "nvidia",
    "bytedance",
    "inception",
    "zhipu",
    "gm",
    "chutes",
    "engy",
    "google-ai",
  ]

  it("has an entry for every Vendor", () => {
    for (const v of allVendors) {
      expect(VENDOR_COLORS[v]).toBeDefined()
    }
  })

  it.each(allVendors)("returns a valid hex color for %s", (vendor) => {
    expect(VENDOR_COLORS[vendor]).toMatch(/^#[0-9A-Fa-f]{6}$/)
  })

  it("maps google to #4285F4", () => {
    expect(VENDOR_COLORS.google).toBe("#4285F4")
  })

  it("maps openai to #00A67E", () => {
    expect(VENDOR_COLORS.openai).toBe("#00A67E")
  })

  it("maps anthropic to #5436DA", () => {
    expect(VENDOR_COLORS.anthropic).toBe("#5436DA")
  })

  it("maps mistral to #7A88FF", () => {
    expect(VENDOR_COLORS.mistral).toBe("#7A88FF")
  })

  it("maps OpenRouter's mistralai provider alias to #7A88FF", () => {
    expect(VENDOR_COLORS.mistralai).toBe("#7A88FF")
  })

  it("maps meta to #0668E1", () => {
    expect(VENDOR_COLORS.meta).toBe("#0668E1")
  })

  it("maps cerebras to #FF4B4B", () => {
    expect(VENDOR_COLORS.cerebras).toBe("#FF4B4B")
  })

  it("maps xai to #7A7A7A", () => {
    expect(VENDOR_COLORS.xai).toBe("#7A7A7A")
  })

  it("maps moonshotai to #2E5A8F", () => {
    expect(VENDOR_COLORS.moonshotai).toBe("#2E5A8F")
  })

  it("maps qwen to #6F3AFA", () => {
    expect(VENDOR_COLORS.qwen).toBe("#6F3AFA")
  })

  it("maps qwencloud to #4F21FF", () => {
    expect(VENDOR_COLORS.qwencloud).toBe("#4F21FF")
  })

  it("maps deepseek to #4D6BFE", () => {
    expect(VENDOR_COLORS.deepseek).toBe("#4D6BFE")
  })

  it("maps nvidia to #76B900", () => {
    expect(VENDOR_COLORS.nvidia).toBe("#76B900")
  })

  it("maps bytedance to #325AB4", () => {
    expect(VENDOR_COLORS.bytedance).toBe("#325AB4")
  })

  it("maps inception to #FF6B35", () => {
    expect(VENDOR_COLORS.inception).toBe("#FF6B35")
  })

  it("maps zhipu to #3B82F6", () => {
    expect(VENDOR_COLORS.zhipu).toBe("#3B82F6")
  })

  it("maps gm to #0F8A7A", () => {
    expect(VENDOR_COLORS.gm).toBe("#0F8A7A")
  })

  it("maps google-ai to #4285F4", () => {
    expect(VENDOR_COLORS["google-ai"]).toBe("#4285F4")
  })

  it("maps engy to #F5511E", () => {
    expect(VENDOR_COLORS.engy).toBe("#F5511E")
  })
})

// ---------------------------------------------------------------------------
// getModelIcon
// ---------------------------------------------------------------------------

describe("getModelIcon", () => {
  // -----------------------------------------------------------------------
  // Model-specific icons (priority 1): gemini, grok, kimi
  // -----------------------------------------------------------------------
  describe("model-specific icons (priority 1)", () => {
    it("returns an icon for gemini model name", () => {
      expect(getModelIcon("gemini-2.0-flash")).not.toBeNull()
    })

    it("returns an icon for Gemini display name (case-insensitive)", () => {
      expect(getModelIcon("Gemini 3 Flash Preview")).not.toBeNull()
    })

    it("returns an icon for grok model name", () => {
      expect(getModelIcon("grok-3")).not.toBeNull()
    })

    it("returns an icon for kimi model name", () => {
      expect(getModelIcon("kimi-k2")).not.toBeNull()
    })

    it("prefers model-specific icon over vendor param for gemini", () => {
      // Even if vendor=google is passed, gemini should use model-specific icon
      const withVendor = getModelIcon("gemini-2.0-flash", "google")
      const withoutVendor = getModelIcon("gemini-2.0-flash")
      // Both should return non-null (model-specific icon takes priority)
      expect(withVendor).not.toBeNull()
      expect(withoutVendor).not.toBeNull()
    })

    it("prefers model-specific icon over vendor param for grok", () => {
      const withVendor = getModelIcon("grok-3", "xai")
      const withoutVendor = getModelIcon("grok-3")
      expect(withVendor).not.toBeNull()
      expect(withoutVendor).not.toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // Vendor icons (priority 2): explicit vendor param
  // -----------------------------------------------------------------------
  describe("vendor icons (priority 2)", () => {
    const vendors: Vendor[] = [
      "google",
      "openai",
      "anthropic",
      "xai",
      "mistral",
      "meta",
      "cerebras",
      "moonshotai",
      "qwen",
      "qwencloud",
      "deepseek",
      "nvidia",
      "bytedance",
      "inception",
      "zhipu",
      "google-ai",
      "chutes",
      "engy",
    ]

    it.each(vendors)("returns an icon when vendor=%s is provided", (vendor) => {
      // Use unknown model name so model-specific icons don't match
      expect(getModelIcon("unknown-model-xyz", vendor)).not.toBeNull()
    })

    it("returns the Mistral icon for OpenRouter's mistralai provider alias", () => {
      expect(getModelIcon("unknown-model-xyz", "mistralai")).not.toBeNull()
    })

    it("returns null for an unrecognized vendor string", () => {
      // Cast to Vendor to bypass type-check — simulating runtime data
      expect(getModelIcon("unknown-model", "nonexistent" as Vendor)).toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // Inferred vendor (priority 3): from model name prefix
  // -----------------------------------------------------------------------
  describe("inferred vendor from model name (priority 3)", () => {
    const inferCases: [string, string][] = [
      ["gpt-4o", "openai"],
      ["gpt-4-turbo", "openai"],
      ["o1-preview", "openai"],
      ["o3-mini", "openai"],
      ["o4-mini", "openai"],
      ["chatgpt-4o", "openai"],
      ["claude-3.5-sonnet", "anthropic"],
      ["claude-opus-4", "anthropic"],
      ["gemini-2.0-flash", "google (model-specific)"],
      ["grok-3", "xai (model-specific)"],
      ["kimi-k2", "moonshotai (model-specific)"],
      ["magistral-small-2509", "mistral"],
      ["mistral-large", "mistral"],
      ["ministral-8b", "mistral"],
      ["pixtral-large", "mistral"],
      ["voxtral-small", "mistral"],
      ["codestral-latest", "mistral"],
      ["llama-3.3-70b", "meta"],
      ["qwen-max", "qwen"],
      ["deepseek-r1", "deepseek"],
      ["nvidia/llama-3.1-nemotron-ultra-253b-v1", "nvidia"],
      ["doubao-seed-1-6-thinking", "bytedance"],
      ["inception-mercury", "inception"],
      ["glm-4.5", "zhipu"],
      ["chatglm-4.5", "zhipu"],
    ]

    it.each(inferCases)("infers an icon for %s (%s)", (modelName) => {
      expect(getModelIcon(modelName)).not.toBeNull()
    })

    it("returns null for a completely unknown model name", () => {
      expect(getModelIcon("some-random-model-name")).toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // Provider prefix stripping (e.g. "google/gemini-3-flash")
  // -----------------------------------------------------------------------
  describe("provider prefix stripping", () => {
    it("strips provider prefix and resolves model-specific icon", () => {
      expect(getModelIcon("google/gemini-3-flash")).not.toBeNull()
    })

    it("strips Google AI Studio prefix and resolves model-specific icon", () => {
      expect(getModelIcon("google-ai/gemini-2.5-flash")).not.toBeNull()
    })

    it("strips Engy prefix and resolves vendor icon", () => {
      expect(getModelIcon("engy/glm-5.2")).not.toBeNull()
    })

    it("strips provider prefix and infers vendor", () => {
      expect(getModelIcon("openai/gpt-4o")).not.toBeNull()
    })

    it("strips provider prefix for anthropic models", () => {
      expect(getModelIcon("anthropic/claude-3.5-sonnet")).not.toBeNull()
    })

    it("strips provider prefix for meta models", () => {
      expect(getModelIcon("meta/llama-3.3-70b")).not.toBeNull()
    })

    it("handles multiple slashes by stripping only the first segment", () => {
      // "foo/gpt-4/turbo" → name = "gpt-4/turbo", starts with "gpt" → openai
      expect(getModelIcon("foo/gpt-4/turbo")).not.toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // Case insensitivity
  // -----------------------------------------------------------------------
  describe("case insensitivity", () => {
    it("handles uppercase model names", () => {
      expect(getModelIcon("GPT-4o")).not.toBeNull()
    })

    it("handles mixed case model names", () => {
      expect(getModelIcon("Claude-3.5-Sonnet")).not.toBeNull()
    })

    it("handles ALLCAPS model names", () => {
      expect(getModelIcon("GEMINI-2.0-FLASH")).not.toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // className passthrough
  // -----------------------------------------------------------------------
  describe("className parameter", () => {
    it("returns an icon with custom className", () => {
      // Should still return non-null when className provided
      expect(getModelIcon("gpt-4o", undefined, "custom-class")).not.toBeNull()
    })

    it("returns an icon with both vendor and className", () => {
      expect(getModelIcon("unknown-model", "openai", "my-icon")).not.toBeNull()
    })
  })

  // -----------------------------------------------------------------------
  // Null / empty / edge cases
  // -----------------------------------------------------------------------
  describe("edge cases", () => {
    it("returns null for an empty string", () => {
      expect(getModelIcon("")).toBeNull()
    })

    it("returns null for whitespace-only string", () => {
      expect(getModelIcon("   ")).toBeNull()
    })

    it("returns null when no vendor and name doesn't match any prefix", () => {
      expect(getModelIcon("some-unknown-model")).toBeNull()
    })

    it("handles model name that is just a slash", () => {
      // "/" → slashIdx=0, name="" → no match → null
      expect(getModelIcon("/")).toBeNull()
    })

    it("handles model name with trailing slash", () => {
      // "google/" → name="" → no match, no vendor → null
      expect(getModelIcon("google/")).toBeNull()
    })
  })
})

// ---------------------------------------------------------------------------
// Auto (DITTO-2770)
// ---------------------------------------------------------------------------

describe("getModelIcon for Auto", () => {
  // Auto's details are its base model's (an OpenAI model) under Auto's name,
  // so the provider handed in alongside it is that base model's. Auto must
  // still show Ditto's own mark, never a provider's logo.
  const autoIds = [
    "ditto/auto",
    "ditto/auto-balanced",
    "ditto/auto-thorough",
    " Ditto/Auto ",
  ]
  const vendors = [undefined, ...Object.keys(VENDOR_COLORS)]

  const iconLabel = (icon: ReturnType<typeof getModelIcon>) => {
    const { container } = render(() => icon)
    return container.querySelector("[role=img]")?.getAttribute("aria-label")
  }

  it.each(autoIds)("%s is the Ditto Router mark for every vendor", (id) => {
    for (const vendor of vendors) {
      expect(iconLabel(getModelIcon(id, vendor)), String(vendor)).toBe(
        "Ditto Router logo"
      )
    }
  })

  it.each(autoIds)(
    "%s as modelId wins over a display name and vendor",
    (id) => {
      for (const vendor of vendors) {
        expect(
          iconLabel(getModelIcon("Auto", vendor, "size-4", id)),
          String(vendor)
        ).toBe("Ditto Router logo")
      }
    }
  )

  it("draws the mark in the text colour on a square canvas", () => {
    const { container } = render(() => getModelIcon("ditto/auto", "openai"))
    const svg = container.querySelector("svg")
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24")
    expect(svg?.getAttribute("fill")).toBe("currentColor")
    const paths = container.querySelectorAll("svg path")
    expect(paths).toHaveLength(1)
    // The Switchstream trace, not a provider's 24-unit mark.
    expect(paths[0].getAttribute("d")).toMatch(/^M1 4\.34C/)
  })

  it("leaves picked models on their provider logo", () => {
    expect(
      iconLabel(
        getModelIcon("GPT-6 Luna", "openai", "size-4", "openai/gpt-6-luna")
      )
    ).toBe("OpenAI logo")
    expect(iconLabel(getModelIcon("Claude Opus", "anthropic"))).toBe(
      "Anthropic logo"
    )
    expect(iconLabel(getModelIcon("qwencloud", "qwencloud"))).toBe(
      "QwenCloud logo"
    )
    expect(iconLabel(getModelIcon("qwencloud/qwen4-max"))).toBe(
      "QwenCloud logo"
    )
    expect(iconLabel(getModelIcon("qwencloud/qwen3-max"))).toBe(
      "QwenCloud logo"
    )
    expect(iconLabel(getModelIcon("qwen/qwen4-max"))).toBe("Qwen logo")
    expect(getModelIcon("qwencloud/")).toBeNull()
  })
})
