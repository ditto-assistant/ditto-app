import { describe, expect, it } from "vitest"
import {
  getProviderFilterLabel,
  normalizeProviderFilterOptions,
} from "./model-filter-options"

describe("provider filter display names", () => {
  it("normalizes brands and raw slugs while preserving supplied display names", () => {
    expect(getProviderFilterLabel({ id: "openai", label: "openai" })).toBe(
      "OpenAI"
    )
    expect(
      getProviderFilterLabel({ id: "meta-llama", label: "meta-llama" })
    ).toBe("Meta Llama")
    expect(getProviderFilterLabel({ id: "new_lab", label: "new_lab" })).toBe(
      "New Lab"
    )
    expect(getProviderFilterLabel({ id: "lab", label: "ResearchHub" })).toBe(
      "ResearchHub"
    )
  })

  it("retains separate server-side IDs and counts when branded labels collide", () => {
    const options = [
      { id: "mistralai", label: "mistralai", count: 12 },
      { id: "mistral", label: "Mistral", count: 3 },
      { id: "meta-llama", label: "meta-llama", count: 8 },
      { id: "meta", label: "Meta", count: 2 },
    ]

    expect(normalizeProviderFilterOptions(options)).toEqual([
      { id: "meta", label: "Meta", count: 2 },
      { id: "meta-llama", label: "Meta Llama", count: 8 },
      { id: "mistral", label: "Mistral (mistral)", count: 3 },
      { id: "mistralai", label: "Mistral (mistralai)", count: 12 },
    ])
    expect(options[0]).toEqual({
      id: "mistralai",
      label: "mistralai",
      count: 12,
    })
  })
})
