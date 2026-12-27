import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import {
  autoEffortLabel,
  autoEffortLevel,
  autoEffortName,
  cachedModelDisplayName,
  parseAutoDecision,
  savedAutoDecision,
} from "./autoDecision"
import { readableModelName, shortModelName } from "./model-display-names"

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

  it("trims and dedupes the candidates before checking the chosen model", () => {
    expect(
      parseAutoDecision({
        mode: "auto",
        model: "a/x",
        candidates: [" a/x ", "a/x", " ", "b/y"],
      })?.candidates
    ).toEqual(["a/x", "b/y"])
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

describe("savedAutoDecision", () => {
  const usage = (routing: Record<string, unknown> | undefined) =>
    ({
      model: "openai/gpt-6-luna",
      execution: {
        routing,
        requestedModel: "openai/gpt-6-luna",
        finalModel: "openai/gpt-6-luna",
        totalAttempts: 1,
        attempts: [
          {
            ordinal: 1,
            routeKind: "native_provider",
            requestedModel: "openai/gpt-6-luna",
            canonicalModel: "openai/gpt-6-luna",
            provider: "openai",
            // The native route sends no reasoning with tools.
            reasoningEffort: "none",
            outcome: "succeeded",
            finalBilled: true,
          },
        ],
      },
    }) as unknown as Parameters<typeof savedAutoDecision>[0]
  const auto = { mode: "auto", level: "quick", tier: "fast", reason: "simple" }

  it("reads Auto's own choice, not the effort the route sent", () => {
    const decision = savedAutoDecision(
      usage({ ...auto, model: "openai/gpt-6-luna", effort: "low" })
    )
    expect(decision?.model).toBe("openai/gpt-6-luna")
    expect(decision?.effort).toBe("low")
  })

  it("names the answering model and no effort for older saved replies", () => {
    const decision = savedAutoDecision(usage(auto))
    expect(decision?.model).toBe("openai/gpt-6-luna")
    expect(decision?.effort).toBeUndefined()
  })

  it("is null for a reply whose model the user picked", () => {
    expect(savedAutoDecision(usage(undefined))).toBeNull()
  })
})

describe("labels", () => {
  it("names an uncatalogued id in the catalog's style", () => {
    expect(readableModelName("openai/gpt-6.1-sol")).toBe("GPT-6.1 Sol")
    expect(readableModelName("anthropic/claude-sonnet-5.5")).toBe(
      "Claude Sonnet 5.5"
    )
    expect(readableModelName("google/gemini-3-flash")).toBe("Gemini 3 Flash")
    expect(readableModelName("openai/gpt-oss-120b")).toBe("GPT OSS 120B")
  })

  it("joins a dashed version into one number", () => {
    expect(readableModelName("claude-haiku-5-5")).toBe("Claude Haiku 5.5")
    expect(readableModelName("anthropic/claude-opus-5-5")).toBe(
      "Claude Opus 5.5"
    )
    expect(readableModelName("openai/gpt-6-1-sol")).toBe("GPT-6.1 Sol")
    expect(readableModelName("claude-sonnet-4-5-20250929")).toBe(
      "Claude Sonnet 4.5 20250929"
    )
    expect(readableModelName("claude-3-5-sonnet")).toBe("Claude 3.5 Sonnet")
    expect(readableModelName("openai/gpt-4-turbo-2024-04-09")).toBe(
      "GPT-4 Turbo 2024 04 09"
    )
    expect(readableModelName("gpt-5-5-2026-12-25")).toBe("GPT-5.5 2026 12 25")
  })

  it("drops the vendor prefix", () => {
    expect(shortModelName("openai/gpt-6-luna")).toBe("gpt-6-luna")
    expect(shortModelName("gpt-6-luna")).toBe("gpt-6-luna")
  })

  it("names known efforts and skips unknown ones", () => {
    expect(autoEffortLabel("none", t)).toBe("No reasoning")
    expect(autoEffortLabel("low", t)).toBe("Low reasoning")
    expect(autoEffortLabel("medium", t)).toBe("Medium reasoning")
    expect(autoEffortLabel("high", t)).toBe("High reasoning")
    expect(autoEffortLabel("xhigh", t)).toBe("Extra high reasoning")
    expect(autoEffortLabel("ultra", t)).toBeUndefined()
    expect(autoEffortLabel(undefined, t)).toBeUndefined()
  })

  it("names the effort alone for the details' Reasoning row", () => {
    expect(
      ["none", "low", "medium", "high", "max"].map((e) => autoEffortName(e, t))
    ).toEqual(["None", "Low", "Medium", "High", "Extra high"])
    expect(autoEffortName("ultra", t)).toBeUndefined()
  })

  it("places each effort on the reasoning meter", () => {
    expect(
      ["none", "minimal", "low", "medium", "high", "xhigh", "max"].map(
        autoEffortLevel
      )
    ).toEqual([0, 1, 1, 2, 3, 4, 4])
    expect(autoEffortLevel("ultra")).toBeUndefined()
    expect(autoEffortLevel(undefined)).toBeUndefined()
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

  it("reads OpenRouter's catalog pages, which hold models", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["openRouterModels", "infinite"], {
      pages: [
        {
          models: [{ id: "moonshotai/kimi-k3", name: "MoonshotAI: Kimi K3" }],
        },
      ],
    })
    expect(cachedModelDisplayName(queryClient, "moonshotai/kimi-k3")).toBe(
      "Kimi K3"
    )
    // A vendor the picker does not know keeps its prefix, as in the picker.
    queryClient.setQueryData(["openRouterModels", "other"], {
      pages: [{ models: [{ id: "acme/rocket-1", name: "Acme: Rocket 1" }] }],
    })
    expect(cachedModelDisplayName(queryClient, "acme/rocket-1")).toBe(
      "Acme: Rocket 1"
    )
  })
})
