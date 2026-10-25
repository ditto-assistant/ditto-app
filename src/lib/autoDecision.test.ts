import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import {
  autoEffortLabel,
  cachedModelDisplayName,
  parseAutoDecision,
  readableModelName,
  shortModelName,
} from "./autoDecision"

const t: TranslateFn = (key) => key

describe("parseAutoDecision", () => {
  it("reads the model, effort and candidates from a model.routing frame", () => {
    expect(
      parseAutoDecision({
        mode: "auto",
        model: "openai/gpt-6.1-sol",
        effort: "medium",
        candidates: ["openai/gpt-6-luna", "openai/gpt-6.1-sol"],
        level: "balanced",
        tier: "capable",
        reason: "standard",
        decisionMs: 180,
      })
    ).toEqual({
      model: "openai/gpt-6.1-sol",
      effort: "medium",
      candidates: ["openai/gpt-6-luna", "openai/gpt-6.1-sol"],
      level: "balanced",
      tier: "capable",
      reason: "standard",
    })
  })

  it("always lists the chosen model among the candidates", () => {
    expect(
      parseAutoDecision({ mode: "auto", model: "a/x", candidates: ["a/y", 3] })
        ?.candidates
    ).toEqual(["a/y", "a/x"])
    // An older backend sent no candidates at all.
    expect(
      parseAutoDecision({ mode: "auto", model: "a/x", tier: "strongest" })
        ?.candidates
    ).toEqual(["a/x"])
  })

  it("ignores frames that are not a complete Auto decision", () => {
    for (const frame of [
      null,
      "auto",
      { mode: "manual", model: "a/x" },
      { mode: "auto" },
      { mode: "auto", model: "  " },
    ]) {
      expect(parseAutoDecision(frame)).toBeNull()
    }
  })
})

describe("labels", () => {
  it("names an uncatalogued id in the catalog's style", () => {
    expect(readableModelName("openai/gpt-6.1-sol")).toBe("GPT-6.1 Sol")
    expect(readableModelName("anthropic/claude-sonnet-5.5")).toBe(
      "Claude Sonnet 5.5"
    )
    expect(readableModelName("google/gemini-3-flash")).toBe("Gemini 3 Flash")
  })

  it("drops the vendor prefix", () => {
    expect(shortModelName("openai/gpt-6-luna")).toBe("gpt-6-luna")
    expect(shortModelName("gpt-6-luna")).toBe("gpt-6-luna")
  })

  it("names known efforts and skips unknown ones", () => {
    expect(autoEffortLabel("none", t)).toBe("No reasoning")
    expect(autoEffortLabel("low", t)).toBe("Low reasoning")
    expect(autoEffortLabel("medium", t)).toBe("Medium reasoning")
    expect(autoEffortLabel("xhigh", t)).toBe("High reasoning")
    expect(autoEffortLabel("ultra", t)).toBeUndefined()
    expect(autoEffortLabel(undefined, t)).toBeUndefined()
  })
})

describe("cachedModelDisplayName", () => {
  it("uses the picker's name from a cached catalog page, else the short id", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["modelsV5", "infinite", 50], {
      pages: [
        {
          items: [
            {
              name: "openai/gpt-6-luna",
              displayName: "OpenAI: GPT-6 Luna",
            },
          ],
        },
      ],
    })
    expect(cachedModelDisplayName(queryClient, "openai/gpt-6-luna")).toBe(
      "GPT-6 Luna"
    )
    expect(cachedModelDisplayName(queryClient, "openai/gpt-6.1-sol")).toBe(
      "GPT-6.1 Sol"
    )
  })
})
