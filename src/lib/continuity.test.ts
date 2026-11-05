import { describe, expect, it } from "vitest"
import { createContinuityFixture } from "@/simulator/continuityFixtures"
import {
  type ContinuityScope,
  isContinuityDemoEnabled,
  resolveContinuityRecap,
  routeContinuityViewRequest,
} from "./continuity"

const scope: ContinuityScope = {
  userId: "sim-user",
  kgId: "",
  threadId: "sim-thread",
}

describe("continuity evidence and scope", () => {
  it("preserves partial coverage, old evidence and inferred next-step uncertainty", () => {
    const recap = createContinuityFixture(scope)
    const result = resolveContinuityRecap(recap, { scope, canRead: true })

    expect(result).toEqual({ kind: "ready", recap })
    expect(recap.coverage).toBe("partial")
    expect(recap.sourceCutoffAt).not.toBe(recap.generatedAt)
    expect(recap.nextStep?.basis).toBe("inferred")
    expect(recap.nextStep?.uncertainty).toContain("not a recorded commitment")
  })

  it.each(["userId", "kgId", "threadId"] as const)(
    "returns no recap content after a %s change",
    (key) => {
      expect(
        resolveContinuityRecap(createContinuityFixture(scope), {
          scope: { ...scope, [key]: "another-scope" },
          canRead: true,
        })
      ).toEqual({ kind: "unavailable", reason: "scope" })
    }
  )

  it("fails closed while scope or access is unresolved, and after revocation", () => {
    const recap = createContinuityFixture(scope)
    expect(
      resolveContinuityRecap(recap, { scope: null, canRead: true })
    ).toEqual({ kind: "unavailable", reason: "scope" })
    for (const canRead of [false, undefined]) {
      expect(resolveContinuityRecap(recap, { scope, canRead })).toEqual({
        kind: "unavailable",
        reason: "access",
      })
    }
    expect(
      resolveContinuityRecap(recap, {
        scope,
        canRead: true,
        unavailableSourceIds: ["sim-continuity-draft"],
      })
    ).toEqual({ kind: "unavailable", reason: "evidence" })
  })

  it("withholds claims when their evidence is missing or unversioned", () => {
    const recap = createContinuityFixture(scope)
    for (const sources of [
      recap.sources.slice(1),
      recap.sources.map((source) => ({ ...source, version: "" })),
    ]) {
      expect(
        resolveContinuityRecap({ ...recap, sources }, { scope, canRead: true })
      ).toEqual({ kind: "unavailable", reason: "evidence" })
    }
    expect(
      resolveContinuityRecap(
        { ...recap, purpose: { ...recap.purpose, sourceIds: [] } },
        { scope, canRead: true }
      )
    ).toEqual({ kind: "unavailable", reason: "evidence" })
  })

  it("does not label evidence newer than the stated cutoff as covered", () => {
    const recap = createContinuityFixture(scope)
    for (const sourceCutoffAt of ["invalid", "2026-11-04T19:00:00.000Z"]) {
      expect(
        resolveContinuityRecap(
          { ...recap, sourceCutoffAt },
          { scope, canRead: true }
        )
      ).toEqual({ kind: "unavailable", reason: "evidence" })
    }
  })

  it("does not turn a completed run into project completion or invent a next step", () => {
    const recap = { ...createContinuityFixture(scope), nextStep: null }
    const before = structuredClone(recap)

    expect(resolveContinuityRecap(recap, { scope, canRead: true })).toEqual({
      kind: "ready",
      recap: before,
    })
    expect(recap.nextStep).toBeNull()
    expect(recap.stoppingPoint.text).toContain("No publishing decision")
    expect(recap).not.toHaveProperty("status")
  })
})

describe("bounded recap view requests", () => {
  it.each([
    ["Please make this shorter.", "compact"],
    ["SHOW   DETAILS", "details"],
    ["focus on the next step", "next"],
  ])("routes %s to a view only", (request, view) => {
    expect(routeContinuityViewRequest(request)).toEqual({ kind: "view", view })
  })

  it.each([
    "",
    "make it better",
    "compact and show details",
    "make it shorter and mark the project done",
    "correct the source: this was published",
    "send the next step to the agent",
    "show details".repeat(20),
  ])("asks instead of guessing or executing %s", (request) => {
    expect(routeContinuityViewRequest(request)).toEqual({ kind: "clarify" })
  })

  it("does not rewrite evidence, source versions or recap facts when adjusting the view", () => {
    const recap = createContinuityFixture(scope)
    const before = structuredClone(recap)

    for (const request of ["compact", "details", "focus next", "mark done"]) {
      routeContinuityViewRequest(request)
    }

    expect(recap).toEqual(before)
  })
})

describe("experimental recap gate", () => {
  const production = {
    search: "?continueDemo=1",
    isDevelopment: false,
    isSimulator: false,
    isStaging: false,
  }

  it("stays unavailable in production even with an explicit query", () => {
    expect(isContinuityDemoEnabled(production)).toBe(false)
  })

  it.each(["isDevelopment", "isSimulator", "isStaging"] as const)(
    "requires explicit opt-in in %s",
    (environment) => {
      const allowed = { ...production, [environment]: true }
      expect(isContinuityDemoEnabled(allowed)).toBe(true)
      for (const search of [
        "",
        "?continueDemo=0",
        "?continueDemo=true",
        "?continueDemo=1&continueDemo=0",
      ]) {
        expect(isContinuityDemoEnabled({ ...allowed, search })).toBe(false)
      }
    }
  )
})
