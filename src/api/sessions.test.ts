import { describe, expect, it } from "vitest"
import {
  isSearchCardSession,
  type Session,
  TEMPORARY_CHAT_SURFACE_CONTEXT,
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

describe("conversation surface context", () => {
  it("pins the temporary-chat surface context the backend understands", () => {
    expect(TEMPORARY_CHAT_SURFACE_CONTEXT).toEqual({
      kind: "temporary_chat",
      version: 1,
    })
  })
})

describe("legacy search-card sessions", () => {
  // The retired Search pane once created real sessions tagged in metadata.
  // They still exist in the backend; the thread lists keep filtering them out.
  it("recognises the metadata marker", () => {
    expect(isSearchCardSession(session())).toBe(false)
    expect(
      isSearchCardSession({
        ...session(),
        metadata: { searchCard: { version: 1, state: "active" } },
      })
    ).toBe(true)
  })
})
