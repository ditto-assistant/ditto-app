import { describe, expect, it } from "vitest"
import type { OnboardingCredits } from "@/api/onboardingProfile"
import {
  buildOnboardingSteps,
  formatTokens,
  ONBOARDING_APPS,
  orderAppsForRole,
  rewardFor,
  safeReturnPath,
  stepProgress,
  suggestHandle,
  wantsCodingAgentStep,
} from "./onboardingModel"

const ids = (input: Parameters<typeof buildOnboardingSteps>[0]) =>
  buildOnboardingSteps(input).map((step) => step.id)

describe("buildOnboardingSteps", () => {
  it("walks a plain signup through terms, role, handle, apps and the close", () => {
    expect(
      ids({ mode: "full", template: false, codingAgent: false, native: false })
    ).toEqual(["terms", "role", "handle", "apps", "done"])
  })

  it("swaps the generic apps step for the template's setup", () => {
    expect(
      ids({ mode: "full", template: true, codingAgent: false, native: false })
    ).toEqual(["terms", "role", "handle", "template", "done"])
  })

  it("adds the coding-agent and notification steps only when they apply", () => {
    expect(
      ids({ mode: "full", template: false, codingAgent: true, native: true })
    ).toEqual([
      "terms",
      "role",
      "handle",
      "apps",
      "agent",
      "notifications",
      "done",
    ])
  })

  it("asks an established account only to accept new terms", () => {
    expect(
      ids({
        mode: "terms-only",
        template: true,
        codingAgent: true,
        native: true,
      })
    ).toEqual(["terms"])
  })

  it("marks the terms as the only step that cannot be skipped", () => {
    const steps = buildOnboardingSteps({
      mode: "full",
      template: false,
      codingAgent: true,
      native: true,
    })
    expect(steps.filter((step) => step.required).map((s) => s.id)).toEqual([
      "terms",
    ])
  })
})

describe("stepProgress", () => {
  const flow = (codingAgent: boolean, native = false) =>
    buildOnboardingSteps({ mode: "full", template: false, codingAgent, native })

  // DITTO-1767: picking Developer added the coding-agent step, and the counter
  // read 2 of 4, then 3 of 5, then 3 of 4 after switching to Something else.
  it("keeps the total when the role adds or removes the coding-agent step", () => {
    for (const id of ["terms", "role", "handle", "apps"] as const) {
      const without = stepProgress(flow(false), id)
      const withAgent = stepProgress(flow(true), id)
      expect(withAgent).toEqual(without)
      expect(without.total).toBe(4)
      expect(without.extra).toBe(false)
    }
    expect(stepProgress(flow(false), "role")).toEqual({
      index: 1,
      total: 4,
      extra: false,
    })
  })

  it("shows the coding-agent step as an extra at the position before it", () => {
    expect(stepProgress(flow(true), "agent")).toEqual({
      index: 3,
      total: 4,
      extra: true,
    })
  })

  it("numbers notifications after the extra step without counting it", () => {
    expect(stepProgress(flow(true, true), "notifications")).toEqual({
      index: 4,
      total: 5,
      extra: false,
    })
    expect(stepProgress(flow(false, true), "notifications")).toEqual({
      index: 4,
      total: 5,
      extra: false,
    })
  })

  it("does not number the closing step", () => {
    expect(stepProgress(flow(false), "done").total).toBe(4)
  })
})

describe("orderAppsForRole", () => {
  const everything = () => true

  it("leads with the apps that matter for the role", () => {
    expect(
      orderAppsForRole("developer", everything).suggested.map((a) => a.id)
    ).toEqual(["github", "slack", "linear", "notion"])
    expect(
      orderAppsForRole("sales", everything).suggested.map((a) => a.id)
    ).toEqual(["google_workspace", "hubspot", "slack", "notion"])
  })

  it("keeps every usable app reachable exactly once", () => {
    const { suggested, more } = orderAppsForRole("founder", everything)
    const all = [...suggested, ...more].map((app) => app.id).sort()
    expect(all).toEqual(ONBOARDING_APPS.map((app) => app.id).sort())
  })

  it("drops apps the account cannot connect, such as flag-gated Telegram", () => {
    const { suggested, more } = orderAppsForRole(
      "creator",
      (app) => app.id !== "telegram"
    )
    expect([...suggested, ...more].some((app) => app.id === "telegram")).toBe(
      false
    )
    expect(suggested.length).toBeLessThanOrEqual(4)
  })

  it("falls back to a sensible default before the role is known", () => {
    expect(orderAppsForRole("", everything).suggested.map((a) => a.id)).toEqual(
      ["google_workspace", "slack", "github", "notion"]
    )
  })

  it("never connects Google through anything but the Composio bundle", () => {
    const google = ONBOARDING_APPS.find((app) => app.id === "google_workspace")
    expect(google?.kind).toBe("google")
  })
})

describe("wantsCodingAgentStep", () => {
  it("follows the role answer when there is one", () => {
    expect(wantsCodingAgentStep("developer", {})).toBe(true)
    expect(wantsCodingAgentStep("marketing", { audience: "developers" })).toBe(
      false
    )
  })

  it("reads developer intent from the landing context before the role", () => {
    expect(wantsCodingAgentStep("", { audience: "developers" })).toBe(true)
    expect(
      wantsCodingAgentStep("", { referrer: "developer.heyditto.ai" })
    ).toBe(true)
    expect(wantsCodingAgentStep("", { intent: "claude-code-memory" })).toBe(
      true
    )
    expect(wantsCodingAgentStep("", { intent: "docs-to-notion" })).toBe(false)
    expect(wantsCodingAgentStep("", {})).toBe(false)
  })
})

describe("rewardFor", () => {
  const credits = (
    overrides: Partial<OnboardingCredits> = {}
  ): OnboardingCredits => ({
    signupGrant: 1_000_000_000,
    cap: 5_000_000_000,
    earned: 0,
    eligible: true,
    eligibleUntil: null,
    rewards: [],
    catalog: [
      { group: "github", amount: 2_000_000_000 },
      { group: "google_workspace", amount: 2_000_000_000 },
      { group: "default", amount: 1_000_000_000 },
    ],
    ...overrides,
  })

  it("pays 2B for GitHub and the Google set, 1B for anything else", () => {
    expect(rewardFor(credits(), "github")).toBe(2_000_000_000)
    expect(rewardFor(credits(), "google_workspace")).toBe(2_000_000_000)
    expect(rewardFor(credits(), "slack")).toBe(1_000_000_000)
  })

  it("clamps the last reward to what is left under the cap", () => {
    expect(rewardFor(credits({ earned: 3_500_000_000 }), "github")).toBe(
      500_000_000
    )
    expect(rewardFor(credits({ earned: 4_000_000_000 }), "slack")).toBe(0)
  })

  it("pays each group once and nothing when the account is not eligible", () => {
    expect(
      rewardFor(
        credits({
          earned: 2_000_000_000,
          rewards: [{ group: "github", amount: 2_000_000_000 }],
        }),
        "github"
      )
    ).toBe(0)
    expect(rewardFor(credits({ eligible: false }), "slack")).toBe(0)
    expect(rewardFor(null, "slack")).toBe(0)
  })
})

describe("formatTokens", () => {
  it("prints the token amounts the way the copy says them", () => {
    expect(formatTokens(1_000_000_000)).toBe("1B")
    expect(formatTokens(2_500_000_000)).toBe("2.5B")
    expect(formatTokens(750_000_000)).toBe("750M")
  })
})

describe("safeReturnPath", () => {
  it("keeps app-internal destinations", () => {
    expect(safeReturnPath("/settings/apps?x=1")).toBe("/settings/apps?x=1")
  })

  it("refuses external, auth and onboarding destinations", () => {
    expect(safeReturnPath("https://evil.example")).toBe("/")
    expect(safeReturnPath("//evil.example")).toBe("/")
    expect(safeReturnPath("/login")).toBe("/")
    expect(safeReturnPath("/onboarding?return=/")).toBe("/")
    expect(safeReturnPath(undefined)).toBe("/")
  })
})

describe("suggestHandle", () => {
  it("offers a valid handle from the sign-in email", () => {
    expect(suggestHandle("Peyton.S@example.com")).toBe("peyton_s")
    expect(suggestHandle("a.very-long-local-part-name@x.com")).toBe(
      "a_very_long_local_pa"
    )
  })

  it("offers nothing it could not claim", () => {
    expect(suggestHandle("ab@x.com")).toBe("")
    expect(suggestHandle(null)).toBe("")
  })
})
