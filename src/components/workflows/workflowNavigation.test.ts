/// <reference lib="dom" />
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  workflowDraftFromHref,
  workflowRunFromHref,
} from "./workflowNavigation"

describe("workflowDraftFromHref", () => {
  const at = (href: string) => new URL(href, window.location.href)

  // The backend writes /ai/workflows; Workflows is a Settings page now
  // (DITTO-2472), so its own URL and the /customize alias count too.
  it.each(["/ai/workflows", "/settings/workflows", "/customize/workflows"])(
    "reads the draft a notification links to at %s",
    (path) => {
      expect(workflowDraftFromHref(at(`${path}?draft=rec-1`))).toBe("rec-1")
    }
  )

  it("is not fooled by other links", () => {
    expect(workflowDraftFromHref(at("/ai/workflows"))).toBeUndefined()
    expect(workflowDraftFromHref(at("/ai/workflows?r=rec-1"))).toBeUndefined()
    expect(workflowDraftFromHref(at("/agents?draft=rec-1"))).toBeUndefined()
    expect(
      workflowDraftFromHref(
        new URL("https://elsewhere.example/ai/workflows?draft=rec-1")
      )
    ).toBeUndefined()
  })
})

describe("workflowRunFromHref", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("reads the run a notification links to, and no other link", () => {
    const at = (href: string) => new URL(href, window.location.href)
    expect(workflowRunFromHref(at("/ai/workflows?r=r1&run=run-1"))).toEqual({
      recipeId: "r1",
      runId: "run-1",
    })
    for (const path of [
      "/settings/workflows",
      "/settings/recipes",
      "/customize/workflows",
    ])
      expect(workflowRunFromHref(at(`${path}?r=r1&run=run-1`)), path).toEqual({
        recipeId: "r1",
        runId: "run-1",
      })
    expect(workflowRunFromHref(at("/settings/models?r=r1&run=run-1"))).toBe(
      undefined
    )
    expect(workflowRunFromHref(at("/ai/workflows?r=r1"))).toBeUndefined()
    expect(
      workflowRunFromHref(
        new URL("https://elsewhere.example/ai/workflows?r=r1&run=run-1")
      )
    ).toBeUndefined()
  })

  // The native app is served from a custom scheme, where a parsed URL's
  // origin reads "null" although the page's own origin does not.
  it("knows its own links in the native app", () => {
    vi.stubGlobal("location", {
      href: "capacitor://localhost/chat",
      origin: "capacitor://localhost",
      protocol: "capacitor:",
      host: "localhost",
    })
    const link = new URL("capacitor://localhost/ai/workflows?r=r1&run=run-1")
    expect(link.origin).toBe("null")
    expect(workflowRunFromHref(link)).toEqual({
      recipeId: "r1",
      runId: "run-1",
    })
    expect(
      workflowRunFromHref(
        new URL("capacitor://elsewhere/ai/workflows?r=r1&run=run-1")
      )
    ).toBeUndefined()
  })
})
