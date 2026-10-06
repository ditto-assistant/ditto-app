/// <reference lib="dom" />
import { describe, expect, it } from "vitest"
import { workflowDraftFromHref } from "./workflowNavigation"

describe("workflowDraftFromHref", () => {
  const at = (href: string) => new URL(href, window.location.href)

  it("reads the draft a notification links to", () => {
    expect(workflowDraftFromHref(at("/ai/workflows?draft=rec-1"))).toBe("rec-1")
  })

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
