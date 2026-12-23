import { describe, expect, it } from "vitest"
import {
  inferenceSessionDisplayTitle,
  isSearchCardSession,
  type Session,
  SessionListSchema,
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

const base = {
  id: "external:inference-abc",
  type: "external",
  status: "active",
  createdAt: "2026-09-05T10:00:00Z",
  updatedAt: "2026-09-05T10:00:00Z",
}

describe("inferenceSessionDisplayTitle", () => {
  const session = (title: string, inference: Record<string, string>) => ({
    title,
    metadata: { kind: "inference_endpoint", inference },
  })

  it("drops the endpoint slug the gateway used to lead session titles with", () => {
    expect(
      inferenceSessionDisplayTitle(
        session("endpoint-2 · claude-code 9e9a93c3", {
          slug: "endpoint-2",
          session: "9e9a93c3-8886-4f4e-9462-ca5a0978cc5b",
          harness: "claude-code",
        })
      )
    ).toBe("claude-code 9e9a93c3")
  })

  it("falls back to the gateway's title shape when the slug is missing", () => {
    expect(
      inferenceSessionDisplayTitle(
        session("work · session cursor-1", { session: "cursor-1" })
      )
    ).toBe("session cursor-1")
    expect(
      inferenceSessionDisplayTitle(
        session("Roadmap · planning", { session: "cursor-1" })
      )
    ).toBe("Roadmap · planning")
  })

  it("leaves named threads and endpoint main threads alone", () => {
    expect(
      inferenceSessionDisplayTitle(
        session("Fix the login redirect", {
          slug: "endpoint-2",
          session: "9e9a93c3-8886-4f4e-9462-ca5a0978cc5b",
        })
      )
    ).toBe("Fix the login redirect")
    expect(
      inferenceSessionDisplayTitle(
        session("inference:endpoint-2", { slug: "endpoint-2", session: "" })
      )
    ).toBe("inference:endpoint-2")
    expect(
      inferenceSessionDisplayTitle({ title: "a · b", metadata: null })
    ).toBe("a · b")
  })

  it("is applied when a session list is parsed", () => {
    const parsed = SessionListSchema.parse({
      items: [
        {
          ...base,
          title: "endpoint-2 · codex 5282a1f0",
          metadata: {
            inference: {
              slug: "endpoint-2",
              session: "5282a1f0-1",
              harness: "codex",
            },
          },
        },
        {
          ...base,
          id: "chat-1",
          type: "chat",
          title: "Weekend · trip",
          metadata: null,
        },
      ],
    })
    expect(parsed.items.map((item) => item.title)).toEqual([
      "codex 5282a1f0",
      "Weekend · trip",
    ])
  })

  it("accepts numeric Discord position fields and normalizes them to strings", () => {
    const parsed = SessionListSchema.parse({
      items: [
        {
          ...base,
          id: "external:discord-chan-1",
          title: "general · Ditto HQ",
          metadata: {
            provider: "discord",
            source: "desktop-local",
            guildId: "guild-1",
            guildName: "Ditto HQ",
            guildPosition: 0,
            categoryId: "cat-1",
            categoryName: "Product",
            categoryPosition: 2,
            position: 5,
          },
        },
      ],
    })
    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0].metadata?.guildPosition).toBe("0")
    expect(parsed.items[0].metadata?.categoryPosition).toBe("2")
    expect(parsed.items[0].metadata?.position).toBe("5")
  })
})
