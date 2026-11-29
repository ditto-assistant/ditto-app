import { describe, expect, it } from "vitest"
import { CONVERSATIONAL_ONBOARDING_STEPS } from "./conversationalOnboarding"
import {
  CHROME_STAGE,
  chromeRevealed,
  chromeShows,
  ONBOARDING_STAGES,
  onboardingStage,
  type ShellChrome,
} from "./onboardingStage"

const member = { inOnboarding: true, consented: true, finished: false }

describe("onboardingStage", () => {
  it("is complete for everyone outside the flow, and once setup ends", () => {
    expect(onboardingStage({ ...member, inOnboarding: false, steps: {} })).toBe(
      "complete"
    )
    expect(
      onboardingStage({
        ...member,
        finished: true,
        steps: { terms: "completed" },
      })
    ).toBe("complete")
    // Dismissed before consent too: an established path takes over.
    expect(
      onboardingStage({
        ...member,
        consented: false,
        finished: true,
        steps: {},
      })
    ).toBe("complete")
  })

  it("holds at consent until both consents are on record", () => {
    expect(onboardingStage({ ...member, consented: false, steps: {} })).toBe(
      "consent"
    )
    // A recorded step cannot skip consent.
    expect(
      onboardingStage({
        ...member,
        consented: false,
        steps: { terms: "completed", inbox: "completed", messaging: "skipped" },
      })
    ).toBe("consent")
  })

  it("opens the chat on consent, even before the Terms step lands", () => {
    expect(onboardingStage({ ...member, steps: {} })).toBe("chat")
    expect(onboardingStage({ ...member, steps: { terms: "completed" } })).toBe(
      "chat"
    )
  })

  it("lets recorded consent stand in for a missing Terms step so later stages still advance", () => {
    expect(
      onboardingStage({
        ...member,
        steps: {
          inbox: "skipped",
          messaging: "completed",
        },
      })
    ).toBe("connect")
    expect(
      onboardingStage({
        ...member,
        steps: {
          inbox: "completed",
          encryption: "skipped",
        },
      })
    ).toBe("agents")
  })

  it("advances to connect on Gmail/Calendar, or after messaging when declined, then agents on encryption", () => {
    expect(
      onboardingStage({
        ...member,
        steps: { terms: "completed", inbox: "completed" },
      })
    ).toBe("connect")
    expect(
      onboardingStage({
        ...member,
        steps: { terms: "completed", inbox: "skipped" },
      })
    ).toBe("chat")
    expect(
      onboardingStage({
        ...member,
        steps: {
          terms: "completed",
          inbox: "skipped",
          messaging: "completed",
        },
      })
    ).toBe("connect")
    expect(
      onboardingStage({
        ...member,
        steps: {
          terms: "completed",
          inbox: "completed",
          encryption: "skipped",
        },
      })
    ).toBe("agents")
    // Legacy accounts mid-setup that resolved agents also advance cleanly.
    expect(
      onboardingStage({
        ...member,
        steps: {
          terms: "completed",
          inbox: "completed",
          agents: "completed",
        },
      })
    ).toBe("agents")
  })

  it("holds tools until encryption (or legacy agents) is decided", () => {
    expect(
      onboardingStage({
        ...member,
        steps: {
          terms: "completed",
          inbox: "completed",
          messaging: "completed",
        },
      })
    ).toBe("connect")
    expect(
      onboardingStage({
        ...member,
        steps: { terms: "completed", inbox: "skipped" },
      })
    ).toBe("chat")
  })

  it("puts every setup step in a stage", () => {
    const staged = new Set<string>(
      ONBOARDING_STAGES.flatMap((stage) => [...stage.steps])
    )
    for (const step of CONVERSATIONAL_ONBOARDING_STEPS)
      expect(staged.has(step)).toBe(true)
  })

  it("never jumps a stage whose steps are still open", () => {
    // Agents chosen, but the inbox and messaging decisions are not made.
    expect(
      onboardingStage({
        ...member,
        steps: { terms: "completed", agents: "completed" },
      })
    ).toBe("chat")
  })

  it("only names steps the setup record accepts", () => {
    const known = new Set<string>(CONVERSATIONAL_ONBOARDING_STEPS)
    for (const stage of ONBOARDING_STAGES)
      for (const step of stage.steps) expect(known.has(step)).toBe(true)
  })
})

describe("shell chrome by stage", () => {
  const all = Object.keys(CHROME_STAGE) as ShellChrome[]
  const shown = (stage: Parameters<typeof chromeShows>[0]) =>
    all.filter((chrome) => chromeShows(stage, chrome)).sort()

  it("shows nothing but the chat before consent", () => {
    expect(shown("consent")).toEqual([])
  })

  it("reveals the chat's own controls first, then navigation, then tools", () => {
    expect(shown("chat")).toEqual(["chat-tools", "notifications"])
    expect(shown("connect")).toEqual([
      "chat-tools",
      "navigation",
      "notifications",
      "sidebar",
    ])
    expect(shown("agents")).toEqual([
      "chat-tools",
      "navigation",
      "notifications",
      "sidebar",
      "tools",
    ])
  })

  it("shows everything, Personal Space included, once setup ends", () => {
    expect(shown("complete")).toEqual([...all].sort())
    expect(chromeShows("agents", "workspace")).toBe(false)
    expect(chromeShows("agents", "settings")).toBe(false)
  })

  it("names exactly what a stage change reveals", () => {
    expect(chromeRevealed("consent", "chat").sort()).toEqual([
      "chat-tools",
      "notifications",
    ])
    expect(chromeRevealed("agents", "complete").sort()).toEqual([
      "settings",
      "workspace",
    ])
    expect(chromeRevealed("chat", "chat")).toEqual([])
    // Skipping setup reveals the rest at once.
    expect(chromeRevealed("chat", "complete").sort()).toEqual([
      "navigation",
      "settings",
      "sidebar",
      "tools",
      "workspace",
    ])
  })
})
