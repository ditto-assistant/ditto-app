import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HomeLink, HomeLinks as HomeLinksData } from "@/api/homeLinks"
import { HomeLinks } from "./HomeLinks"

const mocks = vi.hoisted(() => ({
  data: undefined as HomeLinksData | undefined,
  opened: vi.fn(),
  dismiss: vi.fn(async () => {}),
}))
vi.mock("@/hooks/useHomeLinks", () => ({
  useHomeLinks: () => ({
    query: {
      get data() {
        return mocks.data
      },
      isSuccess: true,
      isRefetchError: false,
    },
    opened: mocks.opened,
    dismiss: mocks.dismiss,
  }),
}))

const link = (patch: Partial<HomeLink>): HomeLink => ({
  id: "a",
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
  senderName: "Omar",
  previewPending: false,
  ...patch,
})

describe("HomeLinks", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("renders nothing when there are no links", () => {
    mocks.data = { recent: [], missed: [], sealed: false }
    const { container } = render(() => <HomeLinks />)
    expect(container.querySelector("[data-home-links]")).toBeNull()
  })

  it("lists recent and missed links, opens in a new tab and records the open", async () => {
    mocks.data = {
      sealed: false,
      recent: [link({ preview: { title: "Index links" } })],
      missed: [
        link({
          id: "b",
          url: "https://linear.app/ditto/issue/ENG-4",
          provider: "linear",
          kind: "issue",
          ref: "ENG-4",
          unread: true,
          senderName: "Sam",
          source: "telegram",
        }),
      ],
    }
    render(() => <HomeLinks />)
    expect(screen.getByRole("heading", { name: "Links" })).toBeTruthy()
    const pr = screen.getByRole("link", { name: /Index links/ })
    expect(pr.getAttribute("href")).toBe(
      "https://github.com/ditto-assistant/backend/pull/12"
    )
    expect(pr.getAttribute("target")).toBe("_blank")
    expect(pr.getAttribute("rel")).toBe("noopener noreferrer")
    expect(pr.textContent).toContain("ditto-assistant/backend #12")
    expect(pr.textContent).toContain("from Omar in Slack")
    expect(screen.getByRole("link", { name: /ENG-4/ }).textContent).toContain(
      "from Sam in Telegram"
    )
    // The unread dot is announced, not only drawn.
    expect(screen.getByRole("img", { name: "Unread" })).toBeTruthy()
    await fireEvent.click(pr)
    expect(mocks.opened).toHaveBeenCalledWith("a")
    // Only missed links can be hidden.
    const hide = screen.getAllByRole("button", { name: /^Hide / })
    expect(hide).toHaveLength(1)
    await fireEvent.click(hide[0])
    expect(mocks.dismiss).toHaveBeenCalledWith("b")
  })

  it("never renders a non-http link", () => {
    mocks.data = {
      sealed: false,
      recent: [link({ url: "javascript:alert(1)", ref: "bad" })],
      missed: [],
    }
    render(() => <HomeLinks />)
    expect(screen.queryByRole("link")).toBeNull()
  })
})
