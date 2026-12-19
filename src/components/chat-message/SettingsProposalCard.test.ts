import { describe, expect, it } from "vitest"
import type { User } from "@/api/getUser"
import { patchSatisfiedBy } from "./SettingsProposalCard"

const basePrefs: User["preferences"] = {
  theme: "dark",
  reasoningEffort: "medium",
  enterKeyBehavior: "send",
  promptAutocomplete: true,
  teeOnly: false,
  preferredModels: {
    mainModel: "openai/gpt-5.5",
    programmerModel: "anthropic/claude-opus-4-8",
    imageModel: "openai/gpt-image-1",
    imageModelSize: "1024x1024",
  },
  voice: {
    readAloudVoice: "alloy",
    realtimeModel: "fast",
  },
  dittoCode: {
    model: "anthropic/claude-sonnet-4-6",
    customInstructions: "Run tests",
    harness: "ditto-code",
  },
  sidebar: {
    organize: "by-agent",
    sort: "priority",
  },
  tools: {
    imageGeneration: true,
    googleSearch: true,
    readLinks: true,
    githubTools: true,
    githubReadOnly: false,
    codeMode: true,
  },
  remoteControlDeliveryMode: "queue",
  timezone: "America/New_York",
}

describe("patchSatisfiedBy", () => {
  it("detects dittoCode harness, model, and customInstructions changes", () => {
    expect(
      patchSatisfiedBy(
        {
          dittoCode: {
            model: "anthropic/claude-sonnet-4-6",
            customInstructions: "Run tests",
            harness: "ditto-code",
          },
        },
        basePrefs
      )
    ).toBe(true)
    expect(
      patchSatisfiedBy(
        {
          dittoCode: {
            model: "anthropic/claude-sonnet-4-6",
            customInstructions: "Run tests",
            harness: "claude-code",
          },
        },
        basePrefs
      )
    ).toBe(false)
    expect(
      patchSatisfiedBy(
        {
          dittoCode: {
            model: "openai/gpt-5.5",
            customInstructions: "Run tests",
          },
        },
        basePrefs
      )
    ).toBe(false)
    // Partial patch setting only harness should appear applied once harness matches.
    expect(
      patchSatisfiedBy(
        {
          dittoCode: {
            harness: "ditto-code",
          } as User["preferences"]["dittoCode"],
        },
        basePrefs
      )
    ).toBe(true)
  })

  it("detects remoteControlDeliveryMode, tools, sidebar, voice, timezone, and teeOnly changes", () => {
    expect(
      patchSatisfiedBy({ remoteControlDeliveryMode: "steer" }, basePrefs)
    ).toBe(false)
    expect(
      patchSatisfiedBy({ remoteControlDeliveryMode: "queue" }, basePrefs)
    ).toBe(true)

    expect(patchSatisfiedBy({ tools: { codeMode: false } }, basePrefs)).toBe(
      false
    )
    expect(patchSatisfiedBy({ tools: { codeMode: true } }, basePrefs)).toBe(
      true
    )

    expect(patchSatisfiedBy({ sidebar: { sort: "updated" } }, basePrefs)).toBe(
      false
    )
    expect(
      patchSatisfiedBy({ voice: { realtimeModel: "smart" } }, basePrefs)
    ).toBe(false)
    expect(patchSatisfiedBy({ timezone: "UTC" }, basePrefs)).toBe(false)
    expect(patchSatisfiedBy({ teeOnly: true }, basePrefs)).toBe(false)
    expect(
      patchSatisfiedBy(
        { preferredModels: { programmerModel: "openai/gpt-5.5" } },
        basePrefs
      )
    ).toBe(false)
  })

  it("compares unset promptAutocomplete and GitHub tool flags against effective defaults", () => {
    const unsetDefaults: User["preferences"] = {
      ...basePrefs,
      promptAutocomplete: undefined,
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
        codeMode: true,
      },
    }
    expect(patchSatisfiedBy({ promptAutocomplete: true }, unsetDefaults)).toBe(
      true
    )
    expect(patchSatisfiedBy({ promptAutocomplete: false }, unsetDefaults)).toBe(
      false
    )
    expect(
      patchSatisfiedBy({ tools: { githubTools: true } }, unsetDefaults)
    ).toBe(true)
    expect(
      patchSatisfiedBy({ tools: { githubTools: false } }, unsetDefaults)
    ).toBe(false)
    expect(
      patchSatisfiedBy({ tools: { githubReadOnly: false } }, unsetDefaults)
    ).toBe(true)
    expect(
      patchSatisfiedBy({ tools: { githubReadOnly: true } }, unsetDefaults)
    ).toBe(false)
  })

  it("treats a Ditto billing fallback proposal as applied only when every field matches", () => {
    const proposal = {
      byokFallback: {
        enabled: true,
        targetKind: "provider" as const,
        targetValue: "openai",
        monthlyLimitCents: 500,
      },
    }
    // Never opted in (older backend omits it, newer sends it off).
    expect(patchSatisfiedBy(proposal, basePrefs)).toBe(false)
    expect(
      patchSatisfiedBy(proposal, {
        ...basePrefs,
        byokFallback: { enabled: false, targetKind: "all" },
      })
    ).toBe(false)
    expect(
      patchSatisfiedBy(proposal, {
        ...basePrefs,
        byokFallback: {
          enabled: true,
          targetKind: "provider",
          targetValue: "openai",
          monthlyLimitCents: 500,
          spentCents: 120,
        },
      })
    ).toBe(true)
    expect(
      patchSatisfiedBy(proposal, {
        ...basePrefs,
        byokFallback: {
          enabled: true,
          targetKind: "provider",
          targetValue: "openai",
          monthlyLimitCents: 1000,
        },
      })
    ).toBe(false)
    expect(
      patchSatisfiedBy({ byokFallback: { enabled: false } }, basePrefs)
    ).toBe(true)
    // An unset limit is the $5 default, so proposing 500 cents is already
    // in effect, while any other limit is still pending.
    const unsetLimit = {
      ...basePrefs,
      byokFallback: {
        enabled: true,
        targetKind: "provider" as const,
        targetValue: "openai",
      },
    }
    expect(patchSatisfiedBy(proposal, unsetLimit)).toBe(true)
    expect(
      patchSatisfiedBy(
        { byokFallback: { ...proposal.byokFallback, monthlyLimitCents: 1000 } },
        unsetLimit
      )
    ).toBe(false)
  })
})
