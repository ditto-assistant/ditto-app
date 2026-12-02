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
})
