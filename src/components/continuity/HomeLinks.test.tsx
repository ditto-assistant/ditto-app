import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HomeLink, HomeLinks as HomeLinksData } from "@/api/homeLinks"
import { HomeLinks } from "./HomeLinks"

const mocks = vi.hoisted(() => ({
  data: undefined as HomeLinksData | undefined,
  account: "default",
  graph: "",
  scope: 0,
  markLink: vi.fn(async () => {}),
  copy: vi.fn(async () => true),
  error: vi.fn(),
  success: vi.fn(),
}))
vi.mock("@/api/homeLinks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/homeLinks")>()),
  markHomeLink: mocks.markLink,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    activeAccountID: () => mocks.account,
    isCurrentPrincipal: () => true,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: mocks.graph }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return mocks.data
    },
    isSuccess: true,
    isRefetchError: false,
  }),
}))
vi.mock(
  "@/components/notifications/notificationList",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/notifications/notificationList")
    >()),
    getNotificationScopeRevision: () => mocks.scope,
  })
)
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copy,
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))

function renderLinks() {
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <HomeLinks />
    </QueryClientProvider>
  ))
}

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
    vi.unstubAllGlobals()
    mocks.account = "default"
    mocks.graph = ""
    mocks.scope = 0
  })

  it("renders nothing when there are no links", () => {
    mocks.data = { recent: [], missed: [], sealed: false }
    const { container } = renderLinks()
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
    renderLinks()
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
    await waitFor(() =>
      expect(mocks.markLink).toHaveBeenCalledWith("a", "opened")
    )
    // Only missed links can be hidden.
    const hide = screen.getAllByRole("button", { name: /^Hide / })
    expect(hide).toHaveLength(1)
    await fireEvent.click(hide[0])
    await waitFor(() =>
      expect(mocks.markLink).toHaveBeenCalledWith("b", "dismiss")
    )
  })

  it.each(["click", "auxclick"])(
    "keeps a blocked Desktop link unread and offers to copy it on %s",
    async (type) => {
      const missed = link({ unread: true })
      mocks.data = { sealed: false, recent: [], missed: [missed] }
      const openExternal = vi.fn(async () => ({ ok: false }))
      vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
      renderLinks()

      await fireEvent(
        screen.getByRole("link"),
        new MouseEvent(type, {
          button: type === "auxclick" ? 1 : 0,
          bubbles: true,
          cancelable: true,
        })
      )
      await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
      expect(openExternal).toHaveBeenCalledWith(missed.url)
      expect(mocks.markLink).not.toHaveBeenCalled()
      expect(screen.getByRole("img", { name: "Unread" })).toBeInTheDocument()

      const [title, options] = mocks.error.mock.calls[0]
      expect(title).toBe("Couldn't open this link.")
      expect(options.action.label).toBe("Copy link")
      await options.action.onClick()
      expect(mocks.copy).toHaveBeenCalledWith(missed.url)
      expect(mocks.markLink).not.toHaveBeenCalled()
    }
  )

  it.each(["click", "auxclick"])(
    "records a Desktop link only once the %s handoff succeeds",
    async (type) => {
      const recent = link({})
      mocks.data = { sealed: false, recent: [recent], missed: [] }
      const handoff = Promise.withResolvers<{ ok: boolean }>()
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: () => handoff.promise,
      })
      renderLinks()

      await fireEvent(
        screen.getByRole("link"),
        new MouseEvent(type, {
          button: type === "auxclick" ? 1 : 0,
          bubbles: true,
          cancelable: true,
        })
      )
      expect(mocks.markLink).not.toHaveBeenCalled()
      handoff.resolve({ ok: true })
      await waitFor(() =>
        expect(mocks.markLink).toHaveBeenCalledWith("a", "opened")
      )
      expect(mocks.error).not.toHaveBeenCalled()
    }
  )

  it("skips recording a Desktop handoff when the active account changes", async () => {
    mocks.data = { sealed: false, recent: [link({})], missed: [] }
    const handoff = Promise.withResolvers<{ ok: boolean }>()
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: () => handoff.promise,
    })
    renderLinks()

    await fireEvent.click(screen.getByRole("link"))
    mocks.account = "other"
    handoff.resolve({ ok: true })
    await handoff.promise
    await Promise.resolve()

    expect(mocks.markLink).not.toHaveBeenCalled()
  })

  it("records a browser middle-click without preventing native navigation", async () => {
    mocks.data = { sealed: false, recent: [link({})], missed: [] }
    renderLinks()
    const event = new MouseEvent("auxclick", {
      button: 1,
      bubbles: true,
      cancelable: true,
    })
    await fireEvent(screen.getByRole("link"), event)
    expect(event.defaultPrevented).toBe(false)
    await waitFor(() =>
      expect(mocks.markLink).toHaveBeenCalledWith("a", "opened")
    )
    expect(mocks.markLink).toHaveBeenCalledOnce()
  })

  it.each([{ button: 2 }, { button: 1, altKey: true }])(
    "leaves other auxiliary gestures native: %o",
    async (options) => {
      mocks.data = { sealed: false, recent: [link({})], missed: [] }
      const openExternal = vi.fn(async () => ({ ok: true }))
      vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
      renderLinks()
      const event = new MouseEvent("auxclick", {
        ...options,
        bubbles: true,
        cancelable: true,
      })
      await fireEvent(screen.getByRole("link"), event)
      expect(event.defaultPrevented).toBe(false)
      expect(openExternal).not.toHaveBeenCalled()
      expect(mocks.markLink).not.toHaveBeenCalled()
    }
  )

  it.each(["account", "graph", "scope"] as const)(
    "discards pending handoff results after a %s change",
    async (scope) => {
      mocks.data = { sealed: false, recent: [link({})], missed: [] }
      const handoff = Promise.withResolvers<{ ok: boolean }>()
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: () => handoff.promise,
      })
      renderLinks()
      await fireEvent.click(screen.getByRole("link"))
      if (scope === "scope") mocks.scope++
      else mocks[scope] = "other"
      handoff.resolve({ ok: false })
      await handoff.promise
      await Promise.resolve()
      expect(mocks.markLink).not.toHaveBeenCalled()
      expect(mocks.error).not.toHaveBeenCalled()
    }
  )

  it.each([
    ["account", true],
    ["account", false],
    ["graph", true],
    ["graph", false],
    ["scope", true],
    ["scope", false],
  ] as const)(
    "discards pending clipboard feedback after a %s change (copied=%s)",
    async (scope, copied) => {
      mocks.data = {
        sealed: false,
        recent: [link({ unread: true })],
        missed: [],
      }
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: async () => ({ ok: false }),
      })
      renderLinks()
      await fireEvent.click(screen.getByRole("link"))
      await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
      const copy = Promise.withResolvers<boolean>()
      mocks.copy.mockReturnValueOnce(copy.promise)
      const pending = mocks.error.mock.calls[0][1].action.onClick()
      if (scope === "scope") mocks.scope++
      else mocks[scope] = "other"
      copy.resolve(copied)
      await pending
      expect(mocks.success).not.toHaveBeenCalled()
      expect(mocks.error).toHaveBeenCalledOnce()
      expect(mocks.markLink).not.toHaveBeenCalled()
    }
  )

  it("never renders a non-http link", () => {
    mocks.data = {
      sealed: false,
      recent: [link({ url: "javascript:alert(1)", ref: "bad" })],
      missed: [],
    }
    renderLinks()
    expect(screen.queryByRole("link")).toBeNull()
  })
})
