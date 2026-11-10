import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import type { HomeLink, HomeLinks } from "@/api/homeLinks"
import {
  createLinkWriteTracker,
  createPreviewPoll,
  homeLinkHref,
  homeLinkImage,
  homeLinkProviderName,
  homeLinkRefLine,
  homeLinkTitle,
  PREVIEW_POLL_BUDGET_MS,
  recordLinkWrite,
  truncate,
  uniqueHomeLinks,
  withLinkDismissed,
  withLinkOpened,
} from "@/lib/homeLinks"

const link = (patch: Partial<HomeLink>): HomeLink => ({
  id: "1",
  url: "https://github.com/ditto-assistant/backend/pull/12",
  provider: "github",
  kind: "pull_request",
  ref: "ditto-assistant/backend #12",
  firstSeenAt: "2026-11-01T00:00:00Z",
  lastSeenAt: "2026-11-02T00:00:00Z",
  mentionCount: 1,
  source: "slack",
  fromSelf: false,
  unread: false,
  previewPending: false,
  ...patch,
})

describe("home links", () => {
  it("prefers the fetched title, then the URL-derived ref", () => {
    expect(homeLinkTitle(link({ preview: { title: "Index links" } }))).toBe(
      "Index links"
    )
    expect(homeLinkTitle(link({}))).toBe("ditto-assistant/backend #12")
    expect(
      homeLinkTitle(
        link({ ref: "", provider: "web", url: "https://example.com/a/b/" })
      )
    ).toBe("example.com/a/b")
  })

  it("shows the ref as a second line only when the title differs", () => {
    expect(homeLinkRefLine(link({}))).toBe("")
    expect(homeLinkRefLine(link({ preview: { title: "Index links" } }))).toBe(
      "ditto-assistant/backend #12"
    )
  })

  it("names known providers and falls back to the host", () => {
    expect(homeLinkProviderName(link({}))).toBe("GitHub")
    expect(
      homeLinkProviderName(
        link({ provider: "web", url: "https://www.example.org/x" })
      )
    ).toBe("example.org")
  })

  it("never renders a non-https image or a non-http link", () => {
    expect(homeLinkImage(link({ preview: { image: "http://x/y.png" } }))).toBe(
      undefined
    )
    expect(homeLinkHref(link({ url: "javascript:alert(1)" }))).toBe(undefined)
  })

  it("truncates titles by code point, never splitting a surrogate pair", () => {
    // 89 ASCII units then an emoji: a UTF-16 slice(0, 90) would keep only
    // the emoji's high surrogate.
    const path = `/${"a".repeat(89 - "example.com/".length)}😀tail`
    const title = homeLinkTitle(
      link({ ref: "", provider: "web", url: `https://example.com${path}` })
    )
    expect(title.endsWith("😀")).toBe(true)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(title)).toBe(false)
  })

  it("never splits a flag or a ZWJ emoji at the limit", () => {
    // 🇫🇷 is two regional-indicator code points; a code-point cut at 3
    // would keep only the first one.
    expect(truncate("ab🇫🇷cd", 3)).toBe("ab🇫🇷")
    expect(truncate("a👩‍👩‍👧b", 2)).toBe("a👩‍👩‍👧")
  })

  it("moves an opened link out of missed and clears unread", () => {
    const data = {
      sealed: false,
      recent: [link({ id: "r", unread: true })],
      missed: [link({ id: "m", unread: true })],
    }
    expect(withLinkOpened(data, "m").missed).toEqual([])
    expect(withLinkOpened(data, "r").recent[0].unread).toBe(false)
    expect(withLinkDismissed(data, "r").recent).toEqual([])
  })
})

describe("preview polling", () => {
  const pending = {
    sealed: false,
    recent: [link({ previewPending: true })],
    missed: [],
  }
  const settled = { ...pending, recent: [link({})] }

  it("keeps polling across cache writes until the time budget runs out", () => {
    let clock = 0
    const poll = createPreviewPoll(() => clock)
    expect(poll(pending)).toBe(6_000)
    // Ten non-fetch cache writes (hide/open) in quick succession: still polling.
    for (let i = 0; i < 10; i++) expect(poll(pending)).toBe(6_000)
    clock = PREVIEW_POLL_BUDGET_MS - 1
    expect(poll(pending)).toBe(6_000)
    clock = PREVIEW_POLL_BUDGET_MS
    expect(poll(pending)).toBe(false)
  })

  it("gives a new scope its own budget instead of an expired one", () => {
    let clock = 0
    const poll = createPreviewPoll(() => clock)
    expect(poll(pending, "graph-a")).toBe(6_000)
    clock = PREVIEW_POLL_BUDGET_MS
    expect(poll(pending, "graph-a")).toBe(false)
    // Same mounted hook, another graph whose previews are still pending.
    expect(poll(pending, "graph-b")).toBe(6_000)
  })

  it("stops when nothing is pending and starts a fresh budget later", () => {
    let clock = 0
    const poll = createPreviewPoll(() => clock)
    expect(poll(settled)).toBe(false)
    clock = 100_000
    expect(poll(pending)).toBe(6_000)
    clock = 100_000 + PREVIEW_POLL_BUDGET_MS - 1
    expect(poll(pending)).toBe(6_000)
  })
})

describe("link write tracker", () => {
  it("pauses every observer of a graph until all its writes settle", () => {
    const writes = createLinkWriteTracker()
    // Two hook instances on graph-a each start a write.
    writes.begin("graph-a")
    writes.begin("graph-a")
    expect(writes.active("graph-a")).toBe(true)
    expect(writes.active("graph-b")).toBe(false)
    writes.end("graph-a")
    expect(writes.active("graph-a")).toBe(true)
    writes.end("graph-a")
    expect(writes.active("graph-a")).toBe(false)
    // An unbalanced end never goes negative.
    writes.end("graph-a")
    writes.begin("graph-a")
    expect(writes.active("graph-a")).toBe(true)
  })
})

describe("uniqueHomeLinks", () => {
  it("keeps recent first and drops a link that also appears in missed", () => {
    const a = link({ id: "a" })
    const b = link({ id: "b" })
    expect(
      uniqueHomeLinks({ sealed: false, recent: [a], missed: [a, b] }).map(
        (l) => l.id
      )
    ).toEqual(["a", "b"])
    expect(uniqueHomeLinks(undefined)).toEqual([])
  })
})

describe("recordLinkWrite", () => {
  const key = ["home-links", "user_memories_u", "u"] as const
  const before: HomeLinks = {
    sealed: false,
    recent: [link({ id: "a", unread: true })],
    missed: [link({ id: "a", unread: true }), link({ id: "b" })],
  }

  it("pauses refetches during the write and reapplies the update after a stale fetch lands", async () => {
    const qc = new QueryClient()
    qc.setQueryData(key, before)
    const tracker = createLinkWriteTracker()
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue()
    let finish!: () => void
    const write = new Promise<void>((resolve) => (finish = resolve))

    const done = recordLinkWrite(
      qc,
      tracker,
      key,
      "kg",
      (d) => withLinkDismissed(d, "a"),
      () => write
    )
    // Mid-write: the optimistic update is in the cache and the scope is busy.
    await vi.waitFor(() =>
      expect(qc.getQueryData<HomeLinks>(key)?.missed.map((l) => l.id)).toEqual([
        "b",
      ])
    )
    expect(tracker.active("kg")).toBe(true)

    // A focus refetch that slipped through returns the pre-write state.
    qc.setQueryData(key, before)
    finish()
    await done

    expect(qc.getQueryData<HomeLinks>(key)?.missed.map((l) => l.id)).toEqual([
      "b",
    ])
    expect(qc.getQueryData<HomeLinks>(key)?.recent).toEqual([])
    expect(tracker.active("kg")).toBe(false)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key })
  })

  it("still ends the write and invalidates when the write fails", async () => {
    const qc = new QueryClient()
    qc.setQueryData(key, before)
    const tracker = createLinkWriteTracker()
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue()
    await expect(
      recordLinkWrite(
        qc,
        tracker,
        key,
        "kg",
        (d) => withLinkOpened(d, "a"),
        () => Promise.reject(new Error("offline"))
      )
    ).rejects.toThrow("offline")
    expect(tracker.active("kg")).toBe(false)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key })
  })
})
