import { describe, expect, it } from "vitest"
import { forgetSurfaceDrafts, scopeSurfaceDraft } from "./surfaceDraftSession"

describe("account-scoped surface drafts", () => {
  it("restores a draft only to its owner and forgets it on sign-out", () => {
    scopeSurfaceDraft("temporary", "session-a", "")
    expect(scopeSurfaceDraft("temporary", "session-b", "A private").text).toBe(
      ""
    )
    expect(scopeSurfaceDraft("temporary", "session-a", "B private").text).toBe(
      "A private"
    )
    expect(scopeSurfaceDraft("temporary", "session-b", "A private").text).toBe(
      "B private"
    )
    forgetSurfaceDrafts("session-a")
    expect(scopeSurfaceDraft("temporary", "session-a", "B private").text).toBe(
      ""
    )
    forgetSurfaceDrafts("session-a")
    forgetSurfaceDrafts("session-b")
  })

  it("does not restore an active draft after its account is forgotten", () => {
    scopeSurfaceDraft("code", "session-c", "")
    forgetSurfaceDrafts("session-c")
    expect(scopeSurfaceDraft("code", "session-c", "old text").text).toBe("")
    forgetSurfaceDrafts("session-c")
  })
})
