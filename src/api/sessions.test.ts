import { describe, expect, it } from "vitest"
import {
  isActiveSearchCardSession,
  reusableSearchCardSession,
  SEARCH_CARD_SURFACE_CONTEXT,
  searchCardSessionMetadata,
  type Session,
  withSearchCardMetadata,
} from "./sessions"

const session = (): Session => ({
  id: "session-4",
  type: "chat",
  title: "Search",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-08-21T00:00:00Z",
  updatedAt: "2026-08-21T00:00:00Z",
})

describe("Search card session metadata", () => {
  it("uses the backend session ID as the stable active Search target", () => {
    const card = withSearchCardMetadata(session())

    expect(card.id).toBe("session-4")
    expect(isActiveSearchCardSession(card)).toBe(true)
    expect(searchCardSessionMetadata(card)).toMatchObject({
      searchCard: { version: 1, state: "active" },
    })
    expect(SEARCH_CARD_SURFACE_CONTEXT).toEqual({
      kind: "search_card",
      version: 1,
    })
  })

  it("keeps dismissed Search cards out of the active Cards queue", () => {
    const dismissed = withSearchCardMetadata(session(), "dismissed")

    expect(isActiveSearchCardSession(dismissed)).toBe(false)
  })

  it("reuses the selected active Search session instead of duplicating it", () => {
    const selected = withSearchCardMetadata(session())

    expect(
      reusableSearchCardSession([selected], selected.id, "regular-thread")
    ).toBe(selected)
    expect(
      reusableSearchCardSession(
        [withSearchCardMetadata(session(), "completed")],
        selected.id,
        null
      )
    ).toBeUndefined()
  })

  it("reuses the newest active Search session when a fresh tab has no selection", () => {
    const older = withSearchCardMetadata({
      ...session(),
      id: "older-search",
      updatedAt: "2026-08-20T00:00:00Z",
    })
    const newest = withSearchCardMetadata({
      ...session(),
      id: "newest-search",
      updatedAt: "2026-08-21T00:00:00Z",
    })

    expect(
      reusableSearchCardSession([newest, older], "", "regular-thread")
    ).toBe(newest)
  })
})
