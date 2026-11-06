import { describe, expect, it } from "vitest"
import type { HomeLink } from "@/api/homeLinks"
import {
  homeLinkHref,
  homeLinkImage,
  homeLinkProviderName,
  homeLinkRefLine,
  homeLinkTitle,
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
})
