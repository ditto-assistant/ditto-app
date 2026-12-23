import { describe, expect, it } from "vitest"
import {
  buildOnboardingSteps,
  safeReturnPath,
  stepProgress,
} from "./onboardingModel"

const ids = (input: Parameters<typeof buildOnboardingSteps>[0]) =>
  buildOnboardingSteps(input).map((step) => step.id)

describe("buildOnboardingSteps", () => {
  it("returns no steps for a plain visit now that the old onboarding flow is gone", () => {
    expect(ids({ mode: "full", template: false, crossTool: null })).toEqual([])
  })

  it("walks a template visit through terms and template setup", () => {
    expect(ids({ mode: "full", template: true, crossTool: null })).toEqual([
      "terms",
      "template",
    ])
  })

  it("walks a paid-ad cross-tool visit through terms, cross-tool steps, and done", () => {
    expect(
      ids({ mode: "full", template: false, crossTool: "one-memory" })
    ).toEqual([
      "terms",
      "ct-tools",
      "ct-brief",
      "ct-connect",
      "ct-verify",
      "done",
    ])
  })

  it("asks an established account only to accept new terms", () => {
    expect(
      ids({
        mode: "terms-only",
        template: true,
        crossTool: "tell-once",
      })
    ).toEqual(["terms"])
  })

  it("marks the terms as the only step that cannot be skipped", () => {
    const steps = buildOnboardingSteps({
      mode: "full",
      template: false,
      crossTool: "tell-once",
    })
    expect(steps.filter((step) => step.required).map((s) => s.id)).toEqual([
      "terms",
    ])
  })
})

describe("stepProgress", () => {
  const crossToolFlow = buildOnboardingSteps({
    mode: "full",
    template: false,
    crossTool: "one-memory",
  })

  it("numbers counted steps and does not count the closing step", () => {
    expect(stepProgress(crossToolFlow, "terms")).toEqual({
      index: 0,
      total: 5,
      extra: false,
    })
    expect(stepProgress(crossToolFlow, "ct-connect")).toEqual({
      index: 3,
      total: 5,
      extra: false,
    })
    expect(stepProgress(crossToolFlow, "done")).toEqual({
      index: 4,
      total: 5,
      extra: true,
    })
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
