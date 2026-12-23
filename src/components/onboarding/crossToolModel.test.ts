import { afterEach, describe, expect, it } from "vitest"
import { type CrossTool, CrossToolSchema } from "@/api/crossTool"
import {
  forgetCrossToolIntent,
  readCrossToolIntent,
  readCrossToolLanding,
  rememberCrossToolIntent,
} from "@/lib/crossToolIntent"
import {
  crossToolIntentFrom,
  crossToolStepIDs,
  crossToolStepResolved,
  plannedTools,
  toolsToChoose,
} from "./crossToolModel"
import { buildOnboardingSteps } from "./onboardingModel"

const state = (patch: Record<string, unknown>): CrossTool =>
  CrossToolSchema.parse({ intent: "one-memory", ...patch })

describe("cross-tool setup model", () => {
  afterEach(() => localStorage.clear())

  it("keeps only setup intent when the visitor opts out between visits", () => {
    const ad = { landing: "home", audience: "team", utm_campaign: "sample" }
    rememberCrossToolIntent("uid-f", "tell-once", ad)
    expect(readCrossToolLanding("uid-f")?.utm_campaign).toBe("sample")
    localStorage.setItem("ditto_analytics_optout", "1")
    expect(readCrossToolLanding("uid-f")).toEqual({ intent: "tell-once" })
    rememberCrossToolIntent("uid-f", "tell-once", ad)
    localStorage.removeItem("ditto_analytics_optout")
    expect(readCrossToolLanding("uid-f")).toEqual({ intent: "tell-once" })
  })

  it("leads with the step each ad promised", () => {
    expect(crossToolStepIDs("one-memory")).toEqual([
      "ct-tools",
      "ct-brief",
      "ct-connect",
      "ct-verify",
    ])
    expect(crossToolStepIDs("switch-ai")).toEqual([
      "ct-tools",
      "ct-brief",
      "ct-connect",
      "ct-verify",
    ])
    expect(crossToolStepIDs("tell-once")).toEqual([
      "ct-brief",
      "ct-tools",
      "ct-connect",
      "ct-verify",
    ])
    expect(toolsToChoose("one-memory")).toBe(2)
    expect(toolsToChoose("switch-ai")).toBe(1)
    expect(toolsToChoose("tell-once")).toBe(1)
  })

  it("builds the cross-tool steps after the Terms", () => {
    const ids = (
      crossTool: Parameters<typeof buildOnboardingSteps>[0]["crossTool"]
    ) =>
      buildOnboardingSteps({
        mode: "full",
        template: false,
        crossTool,
      }).map((s) => s.id)
    expect(ids("tell-once")).toEqual([
      "terms",
      "ct-brief",
      "ct-tools",
      "ct-connect",
      "ct-verify",
      "done",
    ])
    // No intent: no retired generic wizard steps exist.
    expect(ids(null)).toEqual([])
    // A template visit keeps its own flow.
    expect(
      buildOnboardingSteps({
        mode: "full",
        template: true,
        crossTool: "tell-once",
      }).map((s) => s.id)
    ).toEqual(["terms", "template"])
    expect(
      buildOnboardingSteps({
        mode: "terms-only",
        template: false,
        crossTool: "tell-once",
      }).map((s) => s.id)
    ).toEqual(["terms"])
  })

  it("resumes from what the server observed, not from clicks", () => {
    const empty = state({})
    expect(crossToolStepResolved("ct-tools", empty, false)).toBe(false)
    const planned = state({ plan: { tools: ["claude", "cursor", "gemini"] } })
    // Only tools with a verified setup count as chosen.
    expect(plannedTools(planned)).toEqual(["claude", "cursor"])
    expect(crossToolStepResolved("ct-tools", planned, false)).toBe(true)
    const oneConnected = state({
      plan: { tools: ["claude", "cursor"] },
      connections: [
        { tool: "claude", name: "Claude", connectedAt: "2026-11-13T07:00:00Z" },
        { tool: "cursor", name: "Cursor" },
      ],
    })
    expect(crossToolStepResolved("ct-connect", oneConnected, false)).toBe(false)
    // Retrieved by both, but only the server's outcome finishes verify.
    const readNoOutcome = state({
      plan: { tools: ["claude"] },
      connections: [
        {
          tool: "claude",
          connectedAt: "2026-11-13T07:00:00Z",
          retrievedAt: "2026-11-13T07:01:00Z",
        },
      ],
    })
    expect(crossToolStepResolved("ct-verify", readNoOutcome, false)).toBe(false)
    expect(
      crossToolStepResolved(
        "ct-verify",
        state({ outcome: { completed: true, tools: ["claude"] } }),
        false
      )
    ).toBe(true)
    // An explicit skip resolves a step for resuming.
    expect(crossToolStepResolved("ct-verify", empty, true)).toBe(true)
    expect(crossToolStepResolved("ct-brief", undefined, false)).toBe(false)
  })

  it("takes the visit's own link first, then the server, then this browser", () => {
    expect(
      crossToolIntentFrom({ url: "switch-ai", lastTouch: "one-memory" })
    ).toBe("switch-ai")
    expect(
      crossToolIntentFrom({ url: "pricing", lastTouch: "one-memory" })
    ).toBe("one-memory")
    expect(
      crossToolIntentFrom({ firstTouch: "tell-once", local: "one-memory" })
    ).toBe("tell-once")
    expect(crossToolIntentFrom({ local: "one-memory" })).toBe("one-memory")
    expect(
      crossToolIntentFrom({ url: "xad-01", lastTouch: "", local: "<script>" })
    ).toBeNull()
  })

  it("keeps this browser's note per account", () => {
    rememberCrossToolIntent("uid-a", "tell-once")
    expect(readCrossToolIntent("uid-a")).toBe("tell-once")
    expect(readCrossToolIntent("uid-b")).toBeNull()
    expect(readCrossToolIntent("")).toBeNull()
    forgetCrossToolIntent("uid-a")
    expect(readCrossToolIntent("uid-a")).toBeNull()
    localStorage.setItem(
      "ditto.crossToolIntent.v1.uid-c",
      JSON.stringify({
        intent: "tell-once",
        at: Date.now() - 8 * 24 * 3600_000,
      })
    )
    expect(readCrossToolIntent("uid-c")).toBeNull()
    // A stored JSON null is cleaned up, not left to fail on every read.
    localStorage.setItem("ditto.crossToolIntent.v1.uid-d", "null")
    expect(readCrossToolIntent("uid-d")).toBeNull()
    expect(localStorage.getItem("ditto.crossToolIntent.v1.uid-d")).toBeNull()
  })
  it("keeps the ad's landing context with the note, bounded to the allowlist", () => {
    const ad = {
      intent: "switch-ai",
      landing: "home-xad-02",
      utm_source: "x",
      utm_campaign: "nov26_static",
      utm_content: "xad-02",
    }
    rememberCrossToolIntent("uid-e", "switch-ai", ad)
    expect(readCrossToolLanding("uid-e")).toEqual(ad)
    // A later visit without the ad's link keeps what the ad carried.
    rememberCrossToolIntent("uid-e", "switch-ai")
    expect(readCrossToolLanding("uid-e")).toEqual(ad)
    // A link carrying only the intent keeps the ad's campaign values.
    rememberCrossToolIntent("uid-e", "switch-ai", { intent: "switch-ai" })
    expect(readCrossToolLanding("uid-e")).toEqual(ad)
    // A different intent never inherits another ad's campaign.
    rememberCrossToolIntent("uid-e", "tell-once")
    expect(readCrossToolLanding("uid-e")).toEqual({ intent: "tell-once" })
    // A note from before the landing was kept still carries its intent, and a
    // tampered note is cut back to allowlisted values with its own intent.
    localStorage.setItem(
      "ditto.crossToolIntent.v1.uid-f",
      JSON.stringify({ intent: "one-memory", at: Date.now() })
    )
    expect(readCrossToolLanding("uid-f")).toEqual({ intent: "one-memory" })
    localStorage.setItem(
      "ditto.crossToolIntent.v1.uid-g",
      JSON.stringify({
        intent: "one-memory",
        at: Date.now(),
        landing: {
          intent: "tell-once",
          utm_content: "xad-01",
          redirect: "https://evil.example",
          landing: "<script>",
        },
      })
    )
    expect(readCrossToolLanding("uid-g")).toEqual({
      intent: "one-memory",
      utm_content: "xad-01",
    })
    expect(readCrossToolLanding("uid-none")).toBeNull()
  })
})
