import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type AwaySnapshot,
  digestSchema,
  hasAwayRows,
} from "@/lib/awaySnapshot"
import { clearAllGenUIDrafts, genUIDraftFor } from "@/lib/genUIDrafts"
import { DittoHTTPError } from "@/types/errors"
import AwayActions from "./AwayActions"

const fetchDittoAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI,
  // Queries read the same fake server as writes.
  fetchDittoAPIOrThrow: async (...args: unknown[]) => {
    const res = await fetchDittoAPI(...args)
    if (res.err) throw res.err
    return res.ok
  },
}))
const sendConnectorMessage = vi.hoisted(() => vi.fn())
vi.mock("@/api/connectors", async (original) => ({
  ...(await original<object>()),
  sendConnectorMessage,
}))
const openWorkflowTarget = vi.hoisted(() => vi.fn())
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget,
}))
const openThread = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread }),
}))
const requestAgentTask = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useAgentTaskNavigation", () => ({ requestAgentTask }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [], sidebarAgents: () => [] }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => undefined,
}))
vi.mock("@/components/chat-message/feedCards", () => ({
  ToolApprovalCard: () => <p>The approval card</p>,
}))

const incoming = (text: string, extra = {}) => ({
  id: "m1",
  messageId: "m1",
  senderName: "Dana",
  senderAvatarUrl: "",
  text,
  sentAt: "2026-12-22T11:00:00Z",
  isFromSelf: false,
  attachments: [],
  ...extra,
})

/** The parts of the server a row reads, by path. */
let server: {
  messages: Record<string, object[]>
  draft: () => unknown
  approvals: Record<string, object>
  /** Emails by thread, and what a send answers. */
  mail: Record<string, object | Error>
  send: () => unknown
  unreadable?: boolean
}
beforeEach(() => {
  server = {
    messages: { t1: [incoming("Still on for 10?")] },
    draft: () => ({ ok: { draft: "Yes, 10 works", needsDecision: false } }),
    approvals: {},
    mail: {},
    send: () => ({ ok: { state: "sent" } }),
  }
  URL.createObjectURL = () => "blob:image"
  URL.revokeObjectURL = () => {}
  fetchDittoAPI.mockImplementation(
    async (url: string | ((uid: string) => string)) => {
      const path = typeof url === "function" ? url("u1") : url
      if (path === "/api/v5/home/away-digest") return { ok: { state: "saved" } }
      const thread = path.match(/connector-threads\/([^/]+)\/(messages|draft)/)
      if (thread?.[2] === "messages" && server.unreadable)
        return { err: new Error("offline") }
      if (thread?.[2] === "messages")
        return {
          ok: { messages: server.messages[thread[1]] ?? [], hasMore: false },
        }
      if (thread) return server.draft()
      if (path === "/api/v5/home/away-mail/draft-reply") return server.draft()
      if (path === "/api/v5/home/away-mail/send") return server.send()
      if (path.startsWith("/api/v5/home/away-mail?")) {
        const found =
          server.mail[new URLSearchParams(path.split("?")[1]).get("thread")!]
        return found instanceof Error ? { err: found } : { ok: found }
      }
      const approval = path.match(/tool-approvals\/(.+)$/)
      if (approval) return { ok: server.approvals[approval[1]] }
      throw new Error(`unexpected request ${path}`)
    }
  )
})
afterEach(() => {
  clearAllGenUIDrafts()
  vi.clearAllMocks()
})

const since = "2026-12-22T08:00:00Z"
function mount(
  snapshot: Partial<AwaySnapshot>,
  client = new QueryClient(),
  onCollapse = () => {}
) {
  return render(() => (
    <QueryClientProvider client={client}>
      <AwayActions
        snapshot={digestSchema.parse({ awaySince: since, ...snapshot })}
        owner="u1"
        pair="p1"
        onCollapse={onCollapse}
      />
    </QueryClientProvider>
  ))
}
const reply = (id: string, label = "Dana") => ({
  kind: "reply" as const,
  id,
  label,
  provider: "whatsapp",
})
const choices = () =>
  fetchDittoAPI.mock.calls
    .filter(([url]) => url === "/api/v5/home/away-digest")
    .map(([, , options]) => [options.body.choice, options.body.index])
const requested = (part: string) =>
  fetchDittoAPI.mock.calls.filter(([url]) =>
    (typeof url === "function" ? url("u1") : url).includes(part)
  ).length

describe("AwayActions", () => {
  it("lists a notification channel as updates, never as someone waiting", async () => {
    server.messages.jira = [incoming("Omar created a Bug")]
    mount({
      updates: [
        { sessionId: "jira", provider: "slack", name: "#jira", count: 12 },
      ],
    })
    expect(screen.getByText("You are caught up.")).toBeTruthy()
    expect(await screen.findByText("Omar created a Bug")).toBeTruthy()
    expect(screen.getByText("12 updates")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /#jira 12/ }))
    expect(openThread).toHaveBeenCalledWith("jira")
    expect(choices()).toEqual([])
  })

  it("shows a small toggle, not an empty list, when nothing needs you", () => {
    const { container } = mount({})
    expect(screen.getByRole("button", { name: "Hide summary" })).toBeTruthy()
    expect(container.querySelector("[data-away-list]")).toBeNull()
  })

  it("offers Show summary for one that was put away", () => {
    mount({ actions: [reply("t1")], dismissed: true })
    expect(screen.getByRole("button", { name: "Show summary" })).toBeTruthy()
    expect(screen.queryByRole("heading")).toBeNull()
  })

  it("shows who is waiting and what they said, read from the chat", async () => {
    mount({ actions: [reply("t1")] })
    expect(screen.getByRole("heading").textContent).toBe("One thing needs you.")
    expect(await screen.findByText("Still on for 10?")).toBeTruthy()
    // No draft is written until the person asks for one.
    expect(requested("draft-reply")).toBe(0)
  })

  it("drafts on Reply, sends the edited words once, and counts down", async () => {
    sendConnectorMessage.mockResolvedValueOnce({ err: new Error("offline") })
    sendConnectorMessage.mockResolvedValueOnce({
      ok: incoming("See you at 10", { isFromSelf: true }),
    })
    mount({ actions: [reply("t1"), reply("t2", "Theo")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    await vi.waitFor(() => expect(box.value).toBe("Yes, 10 works"))
    expect(sendConnectorMessage).not.toHaveBeenCalled()

    fireEvent.input(box, { target: { value: "See you at 10" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    // What they wrote is still there, and a retry is the same message.
    expect(box.value).toBe("See you at 10")
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    const [first, second] = sendConnectorMessage.mock.calls
    expect(second.slice(0, 3)).toEqual(["t1", "See you at 10", first[2]])
    expect(screen.getByRole("heading").textContent).toBe("One thing needs you.")
  })

  it("grows the box to the whole draft where CSS cannot", async () => {
    // jsdom has no layout: one 20px line for every ten characters.
    const height = vi
      .spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLTextAreaElement) {
        return Math.ceil(this.value.length / 10) * 20
      })
    const draft = "A long draft. ".repeat(30).trim()
    server.draft = () => ({ ok: { draft, needsDecision: true } })
    mount({ actions: [reply("t1")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    await vi.waitFor(() => expect(box.value).toBe(draft))
    await vi.waitFor(() => expect(box.style.height).toBe("840px"))
    height.mockRestore()
  })

  it("keeps what the person typed when the draft arrives late", async () => {
    let answer = (_: unknown) => {}
    server.draft = () => new Promise((resolve) => (answer = resolve))
    const client = new QueryClient()
    const drafted = Promise.withResolvers<void>()
    client.getQueryCache().subscribe(({ query }) => {
      if (query.queryKey[0] === "away-reply-draft" && query.state.data)
        drafted.resolve()
    })
    mount({ actions: [reply("t1")] }, client)
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    fireEvent.input(box, { target: { value: "On my way" } })
    answer({ ok: { draft: "Yes, 10 works" } })
    await drafted.promise
    flush()
    expect(box.value).toBe("On my way")
  })

  it("leaves an empty box when no draft can be written", async () => {
    server.draft = () => ({ err: new Error("nope") })
    mount({ actions: [reply("t1")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    await vi.waitFor(() =>
      expect(screen.queryByText("Ditto is drafting a reply…")).toBeNull()
    )
    expect(box.value).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(sendConnectorMessage).not.toHaveBeenCalled()
  })

  it("sends pasted images with the words, and a retry is the same message", async () => {
    sendConnectorMessage.mockResolvedValueOnce({ err: new Error("offline") })
    sendConnectorMessage.mockResolvedValueOnce({
      ok: incoming("Yes, 10 works", { isFromSelf: true }),
    })
    mount({ actions: [reply("t1")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    await vi.waitFor(() => expect(box.value).toBe("Yes, 10 works"))
    const image = (name: string) => new File(["x"], name, { type: "image/png" })
    const paste = (...files: File[]) =>
      fireEvent.paste(box, { clipboardData: { files, items: [] } })
    paste(image("map.png"), image("menu.png"))
    // Plain text still pastes as text.
    expect(paste(new File(["x"], "a.txt", { type: "text/plain" }))).toBe(true)
    fireEvent.click(await screen.findByRole("button", { name: /menu.png/ }))
    await vi.waitFor(() =>
      expect(screen.queryByRole("img", { name: "menu.png" })).toBeNull()
    )

    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    // The image is still there to try again with.
    expect(screen.getByRole("img", { name: "map.png" })).toBeTruthy()
    // A paste the app turns away changes nothing, so this is still a retry.
    const huge = image("huge.png")
    Object.defineProperty(huge, "size", { value: 100 * 1024 * 1024 })
    const RealFile = File
    vi.stubGlobal(
      "File",
      class extends RealFile {
        constructor(
          parts: BlobPart[],
          name: string,
          options?: FilePropertyBag
        ) {
          super(parts, name, options)
          if (parts[0] === huge)
            Object.defineProperty(this, "size", { value: huge.size })
        }
      }
    )
    paste(huge)
    vi.unstubAllGlobals()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/too large/)
    )
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    const [first, second] = sendConnectorMessage.mock.calls
    expect(first[1]).toBe("Yes, 10 works")
    expect(first[3].files.map((f: File) => f.name)).toEqual(["map.png"])
    expect(second.slice(1, 4)).toEqual(first.slice(1, 4))
  })

  it("sends an image on its own", async () => {
    server.draft = () => ({ err: new Error("nope") })
    sendConnectorMessage.mockResolvedValueOnce({
      ok: incoming("", { isFromSelf: true }),
    })
    mount({ actions: [reply("t1")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = await screen.findByRole("textbox")
    fireEvent.paste(box, {
      clipboardData: {
        files: [new File(["x"], "map.png", { type: "image/png" })],
        items: [],
      },
    })
    await screen.findByRole("img", { name: "map.png" })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    expect(sendConnectorMessage.mock.calls[0][1]).toBe("")
  })

  it("does not offer another try when a failed send had arrived", async () => {
    sendConnectorMessage.mockImplementationOnce(async () => {
      server.messages.t1 = [incoming("Yes, 10 works", { isFromSelf: true })]
      return { err: new Error("connection reset") }
    })
    // The open chat, already in the cache without the reply.
    const client = new QueryClient()
    const chat = ["connector-messages", "u1", "t1"]
    client.setQueryData(chat, [])
    const refreshed = Promise.withResolvers<void>()
    client.getQueryCache().subscribe(({ query }) => {
      if (query.queryKey[0] === chat[0] && query.state.isInvalidated)
        refreshed.resolve()
    })
    mount({ actions: [reply("t1")] }, client)
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    await vi.waitFor(() => expect(box.value).toBe("Yes, 10 works"))
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    await refreshed.promise
  })

  it("keeps unsent words when the chat was answered from elsewhere", async () => {
    sendConnectorMessage.mockImplementationOnce(async () => {
      server.messages.t1 = [incoming("on my way", { isFromSelf: true })]
      return { err: new Error("offline") }
    })
    mount({ actions: [reply("t1")] })
    await screen.findByText("Still on for 10?")
    fireEvent.click(screen.getByRole("button", { name: "Reply: Dana" }))
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
    fireEvent.input(box, { target: { value: "See you at 10" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    expect(genUIDraftFor("away-reply:u1:t1")?.reply).toBe("See you at 10")
  })

  it("sends them to the chat when its messages cannot be read", async () => {
    server.unreadable = true
    mount({ actions: [reply("t1")] })
    expect(await screen.findByText("Couldn't load messages")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Reply:/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Open chat: Dana" }))
    await vi.waitFor(() => expect(choices()).toEqual([["open", 0]]))
  })

  it("knows a chat that was answered somewhere else", async () => {
    server.messages.t1 = [incoming("on my way", { isFromSelf: true })]
    mount({ actions: [reply("t1")] })
    expect(await screen.findByText("Replied to Dana")).toBeTruthy()
    expect(screen.getByRole("heading").textContent).toBe("You are caught up.")
  })

  it("opens the approval itself, and never decides from the row", async () => {
    server.approvals.a1 = {
      id: "a1",
      status: "pending",
      toolName: "gmail_send",
      toolTitle: "Send email",
      summary: "Launch timeline",
    }
    mount({ actions: [{ kind: "approval", id: "a1" }] })
    expect(await screen.findByText("Launch timeline")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Review: Send email" }))
    expect(await screen.findByText("The approval card")).toBeTruthy()
    expect(choices()).toEqual([])
  })

  it("closes an approval when its time runs out", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      server.approvals.a1 = {
        id: "a1",
        status: "pending",
        toolName: "gmail_send",
        toolTitle: "Send email",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }
      mount({ actions: [{ kind: "approval", id: "a1" }] })
      await screen.findByRole("button", { name: "Review: Send email" })
      vi.advanceTimersByTime(75_000)
      expect(await screen.findByText("Expired: Send email")).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it("says how an approval ended", async () => {
    server.approvals.a1 = {
      id: "a1",
      status: "rejected",
      toolName: "gmail_send",
      toolTitle: "Send email",
    }
    mount({ actions: [{ kind: "approval", id: "a1" }] })
    expect(await screen.findByText("Rejected: Send email")).toBeTruthy()
    expect(screen.getByRole("heading").textContent).toBe("You are caught up.")
  })

  it("skips one row by its place in the saved list, and undoes it", async () => {
    server.messages.t2 = [incoming("Which venue?")]
    mount({ actions: [{ kind: "approval", id: "a1" }, reply("t2", "Theo")] })
    fireEvent.click(
      await screen.findByRole("button", { name: "Dismiss: Theo" })
    )
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
    expect(
      await screen.findByRole("button", { name: "Reply: Theo" })
    ).toBeTruthy()
    expect(choices()).toEqual([
      ["skip", 1],
      ["restore", 1],
    ])
  })

  describe("putting a row away", () => {
    const row = (name: string) =>
      screen
        .getByRole("button", { name })
        .closest<HTMLElement>("[data-away-swipe]")!
    /** One finger from the middle of the row, by so many pixels. */
    const swipe = (el: HTMLElement, dx: number, dy = 0, last = "pointerUp") => {
      vi.spyOn(el, "clientWidth", "get").mockReturnValue(360)
      const at = (x: number, y: number) => ({
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        clientX: 200 + x,
        clientY: 200 + y,
      })
      fireEvent.pointerDown(el, at(0, 0))
      fireEvent.pointerMove(el, at(dx / 2, dy / 2))
      fireEvent.pointerMove(el, at(dx, dy))
      if (last === "pointerUp") fireEvent.pointerUp(el, at(dx, dy))
      else fireEvent.pointerCancel(el, at(dx, dy))
      flush()
    }
    const two = {
      actions: [reply("t1"), reply("t2", "Theo")],
    }
    beforeEach(() => {
      server.messages.t2 = [incoming("Which venue?")]
    })

    it("dismisses with a swipe to the left, one after another", async () => {
      mount(two)
      await screen.findByText("Which venue?")
      swipe(row("Reply: Dana"), -150)
      swipe(row("Reply: Theo"), -150)
      expect(await screen.findByText("Dismissed: Dana")).toBeTruthy()
      expect(await screen.findByText("Dismissed: Theo")).toBeTruthy()
      expect(choices()).toEqual([
        ["skip", 0],
        ["skip", 1],
      ])
      expect(screen.getByRole("heading").textContent).toBe("You are caught up.")
    })

    it("does nothing for a short pull, a scroll or a lost touch", async () => {
      mount(two)
      await screen.findByText("Which venue?")
      swipe(row("Reply: Dana"), -60)
      swipe(row("Reply: Dana"), -150, 200)
      swipe(row("Reply: Dana"), -150, 0, "pointerCancel")
      swipe(row("Reply: Dana"), 150, 0, "pointerCancel")
      expect(choices()).toEqual([])
      expect(screen.queryByText("Snooze until")).toBeNull()
    })

    it("goes by where the finger lifts, and starts each pull fresh", async () => {
      mount(two)
      await screen.findByText("Which venue?")
      const el = row("Reply: Dana")
      vi.spyOn(el, "clientWidth", "get").mockReturnValue(360)
      const at = (x: number) => ({
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        clientX: 200 + x,
        clientY: 100,
      })
      const pull = (moved: number, lifted: number) => {
        fireEvent.pointerDown(el, at(0))
        fireEvent.pointerMove(el, at(moved / 2))
        fireEvent.pointerMove(el, at(moved))
        flush()
        const shown = el.querySelector("[data-away-swipe-action]")!.className
        fireEvent.pointerUp(el, at(lifted))
        flush()
        return shown.includes("bg-foreground")
      }
      expect(pull(-150, -20)).toBe(true)
      expect(pull(-60, -20)).toBe(false)
      expect(choices()).toEqual([])
      pull(-60, -150)
      expect(await screen.findByText("Dismissed: Dana")).toBeTruthy()
    })

    it("does not ask for a time again after Dismiss and Undo", async () => {
      mount({ workflows: [{ recipeId: "r1", name: "Triage", runs: 1 }] })
      fireEvent.click(screen.getByRole("button", { name: "Snooze: Triage" }))
      await screen.findByText("Snooze until")
      fireEvent.click(screen.getByRole("button", { name: "Dismiss: Triage" }))
      await screen.findByText("Dismissed: Triage")
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      await screen.findByRole("button", { name: "Snooze: Triage" })
      expect(screen.queryByText("Snooze until")).toBeNull()
    })

    it("asks for a time after a swipe to the right, and undoes it", async () => {
      mount(two)
      await screen.findByText("Which venue?")
      const before = Date.now()
      swipe(row("Reply: Theo"), 150)
      const picker = await screen.findByRole("group", {
        name: "Snooze until: Theo",
      })
      expect(choices()).toEqual([])
      const later = within(picker).getByText("In 3 hours")
      fireEvent.pointerDown(later)
      fireEvent.click(later)
      expect(await screen.findByText(/^Snoozed until .+: Theo$/)).toBeTruthy()
      expect(screen.getByRole("heading").textContent).toBe(
        "One thing needs you."
      )
      const { body } = fetchDittoAPI.mock.calls.findLast(
        ([url]) => url === "/api/v5/home/away-digest"
      )![2]
      expect([body.choice, body.index]).toEqual(["snooze", 1])
      expect(Date.parse(body.until) - before).toBeGreaterThanOrEqual(
        3 * 3_600_000
      )
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      expect(
        await screen.findByRole("button", { name: "Reply: Theo" })
      ).toBeTruthy()
    })

    it("brings a row back when its time is over, without a reload", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
      try {
        const snoozedUntil = new Date(Date.now() + 60_000).toISOString()
        mount({ actions: [{ ...reply("t1"), snoozedUntil }] })
        expect(screen.queryByText("Dana")).toBeNull()
        expect(screen.getByRole("heading").textContent).toBe(
          "You are caught up."
        )
        vi.advanceTimersByTime(75_000)
        flush()
        expect(screen.getByRole("heading").textContent).toBe(
          "One thing needs you."
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it("puts away quiet lines by their own lists", async () => {
      mount({
        actions: [{ kind: "job", id: "j1", label: "Q4 plan" }],
        workflows: [
          { recipeId: "r0", name: "Gone", runs: 1, state: "skipped" },
          { recipeId: "r1", name: "Inbox triage", runs: 1 },
        ],
        updates: [
          { sessionId: "s1", provider: "slack", name: "alerts", count: 2 },
        ],
      })
      expect(screen.queryByText("Gone")).toBeNull()
      for (const name of ["Inbox triage", "alerts", "Q4 plan"]) {
        fireEvent.click(
          screen.getByRole("button", { name: `Dismiss: ${name}` })
        )
        expect(await screen.findByText(`Dismissed: ${name}`)).toBeTruthy()
      }
      const posted = fetchDittoAPI.mock.calls
        .filter(([url]) => url === "/api/v5/home/away-digest")
        .map(([, , { body }]) => [body.target, body.index])
      expect(posted).toEqual([
        ["workflow", 1],
        ["update", 0],
        [undefined, 0],
      ])
    })

    it("leaves the other rows as they are", async () => {
      mount({
        ...two,
        workflows: [{ recipeId: "r1", name: "Triage", runs: 1 }],
      })
      await screen.findByText("Which venue?")
      const other = screen.getByText("Which venue?")
      const same = (step: string) =>
        expect([step, other.isConnected]).toEqual([step, true])
      fireEvent.click(screen.getByRole("button", { name: "Snooze: Triage" }))
      await screen.findByText("In 3 hours")
      same("asked")
      fireEvent.click(screen.getByText("In 3 hours"))
      await screen.findByText(/^Snoozed until/)
      same("snoozed")
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      await screen.findByRole("button", { name: "Snooze: Triage" })
      same("undone")
      fireEvent.click(screen.getByRole("button", { name: "Dismiss: Dana" }))
      await screen.findByText("Dismissed: Dana")
      same("dismissed")
    })

    it("keeps the row when the choice was not saved", async () => {
      mount(two)
      await screen.findByText("Which venue?")
      fetchDittoAPI.mockResolvedValueOnce({ err: new Error("offline") })
      swipe(row("Reply: Dana"), -150)
      expect(await screen.findByRole("alert")).toBeTruthy()
      expect(screen.getByRole("button", { name: "Reply: Dana" })).toBeTruthy()
    })
  })

  it("lists what else happened below, and opens it", async () => {
    const opened = Promise.withResolvers<unknown>()
    requestAgentTask.mockImplementationOnce(opened.resolve)
    mount({
      actions: [{ kind: "job", id: "j1", label: "Q4 plan" }],
      counts: { agentSends: 2 },
      workflows: [
        {
          recipeId: "r1",
          runId: "run-1",
          name: "Inbox triage",
          headline: "Gmail needs reconnecting",
          runs: 3,
          failures: 3,
          failing: true,
        },
      ],
    })
    // Finished work is news, not something waiting on them.
    expect(screen.getByRole("heading").textContent).toBe("You are caught up.")
    expect(screen.getByText("Failed 3 times in a row")).toBeTruthy()
    expect(
      screen.getByText("Your agents sent 2 messages for you.")
    ).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /^Inbox triage/ }))
    expect(openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "r1",
      runId: "run-1",
    })
    fireEvent.click(screen.getByRole("button", { name: /^Q4 plan/ }))
    expect(await opened.promise).toEqual({
      userId: "u1",
      kgID: "",
      jobId: "j1",
    })
  })

  it("holds a long list to five rows until asked", async () => {
    const ids = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"]
    mount({ actions: ids.map((id) => reply(id, id)) })
    expect(screen.getByRole("heading").textContent).toBe("7 things need you.")
    expect(screen.getAllByRole("button", { name: /^Reply:/ })).toHaveLength(5)
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }))
    await vi.waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Reply:/ })).toHaveLength(7)
    )
  })

  it("keeps the decisions when the workflow list is unreadable", () => {
    const parsed = digestSchema.parse({
      awaySince: since,
      actions: [{ kind: "reply", id: "t1" }],
      workflows: "soon",
    })
    expect(parsed.actions).toHaveLength(1)
    expect(parsed.workflows).toBeUndefined()
    expect(hasAwayRows(parsed)).toBe(true)
  })

  it("saves a choice on the cached turn without refreshing the chat", async () => {
    const key = ["conversations", "u1", "", "main"]
    const awayDigest = {
      awaySince: since,
      actions: [reply("t1"), reply("t2", "Theo")],
      dismissed: false,
    }
    const client = new QueryClient()
    client.setQueryData(key, {
      pages: [
        {
          items: [
            {
              id: "p1",
              metadata: { other: 1, awayDigest: { ...awayDigest, later: 2 } },
            },
          ],
        },
      ],
      pageParams: [""],
    })
    const digest = () =>
      client.getQueryData<{ pages: { items: { metadata: unknown }[] }[] }>(key)
        ?.pages[0].items[0].metadata

    mount(awayDigest, client)
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: Dana" }))
    // Fields this build does not know about stay.
    await vi.waitFor(() =>
      expect(digest()).toEqual({
        other: 1,
        awayDigest: {
          ...awayDigest,
          later: 2,
          actions: [
            { ...awayDigest.actions[0], state: "skipped" },
            awayDigest.actions[1],
          ],
        },
      })
    )
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  })

  describe("email", () => {
    const priya = {
      account: "ca1",
      thread: "e1",
      label: "Priya",
      waiting: true,
    }
    const unsent = {
      account: "ca1",
      thread: "e2",
      draft: "r-2",
      label: "Sam",
    }
    const email = {
      state: "waiting",
      messageId: "m1",
      sentAt: "2026-12-22T11:00:00Z",
      name: "Priya Raman",
      subject: "Checklist",
      text: "Can you send it?",
      to: ["priya@northwind.example"],
      url: "https://mail.google.com/mail/?authuser=me#all/e1",
    }
    const saved = {
      ...email,
      state: "draft",
      messageId: "d1",
      name: "Sam Okafor",
      subject: "Photos",
      text: "These are great",
      to: ["sam@okafor.example"],
    }
    const failure = (code: string, status: number) =>
      new DittoHTTPError(status, "no", { payload: { code } })
    const sends = () =>
      fetchDittoAPI.mock.calls
        .filter(([url]) => url === "/api/v5/home/away-mail/send")
        .map(([, , options]) => options.body)
    beforeEach(() => {
      server.mail = { e1: email, e2: saved }
    })

    it("drafts an answer on Reply, says where it goes, and sends it", async () => {
      mount({ emails: [priya] })
      expect(screen.getByRole("heading").textContent).toBe(
        "One thing needs you."
      )
      expect(await screen.findByText("Can you send it?")).toBeTruthy()
      expect(screen.getByText("Checklist")).toBeTruthy()
      expect(requested("draft-reply")).toBe(0)
      fireEvent.click(screen.getByRole("button", { name: /^Reply: Priya/ }))
      expect(
        await screen.findByText("To: priya@northwind.example")
      ).toBeTruthy()
      const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
      await vi.waitFor(() => expect(box.value).toBe("Yes, 10 works"))
      expect(sends()).toEqual([])
      fireEvent.input(box, { target: { value: "Here it is" } })
      fireEvent.click(screen.getByRole("button", { name: "Send" }))
      expect(await screen.findByText("Replied to Priya Raman")).toBeTruthy()
      expect(sends()).toEqual([
        { account: "ca1", thread: "e1", messageId: "m1", text: "Here it is" },
      ])
      expect(screen.getByRole("heading").textContent).toBe("You are caught up.")
    })

    it("shows a draft in full and sends it as it was saved", async () => {
      mount({ emails: [unsent] })
      // Theirs to finish, but nobody is waiting for it.
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Nobody is waiting on you."
      )
      expect(await screen.findByText("Photos")).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: /^Review: Sam/ }))
      expect(await screen.findByText("To: sam@okafor.example")).toBeTruthy()
      expect(
        screen.getByRole("link", { name: "Open in Gmail" }).getAttribute("href")
      ).toContain("https://mail.google.com/")
      expect(requested("draft-reply")).toBe(0)
      fireEvent.click(screen.getByRole("button", { name: "Send" }))
      expect(await screen.findByText("Sent to Sam Okafor")).toBeTruthy()
      expect(sends()).toEqual([
        { account: "ca1", thread: "e2", messageId: "d1", draft: "r-2" },
      ])
    })

    it("counts a waiting email whose answer they had started", async () => {
      mount({ emails: [{ ...unsent, waiting: true }] })
      expect(screen.getByRole("heading").textContent).toBe(
        "One thing needs you."
      )
      expect(
        await screen.findByText("You started a reply: Photos")
      ).toBeTruthy()
    })

    it("shows the newer email when one came in, and keeps their words", async () => {
      server.send = () => {
        server.mail.e1 = { ...email, messageId: "m2", text: "Never mind!" }
        return { err: failure("away_mail_changed", 409) }
      }
      mount({ emails: [priya] })
      await screen.findByText("Can you send it?")
      fireEvent.click(screen.getByRole("button", { name: /^Reply: Priya/ }))
      const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement
      fireEvent.input(box, { target: { value: "Here it is" } })
      fireEvent.click(screen.getByRole("button", { name: "Send" }))
      expect((await screen.findByRole("alert")).textContent).toBe(
        "This changed in Gmail. Check it again before you send it."
      )
      expect(await screen.findByText("Never mind!")).toBeTruthy()
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
        "Here it is"
      )
    })

    it("does not offer another try when a failed send went out", async () => {
      server.send = () => {
        server.mail.e1 = { ...email, state: "answered" }
        return { err: new Error("connection reset") }
      }
      mount({ emails: [priya] })
      await screen.findByText("Can you send it?")
      fireEvent.click(screen.getByRole("button", { name: /^Reply: Priya/ }))
      const box = await screen.findByRole("textbox")
      fireEvent.input(box, { target: { value: "Here it is" } })
      fireEvent.click(screen.getByRole("button", { name: "Send" }))
      expect(await screen.findByText("Replied to Priya Raman")).toBeTruthy()
      expect(screen.queryByRole("alert")).toBeNull()
    })

    it("sends them to Gmail when nobody knows whether it went out", async () => {
      server.send = () => ({ err: failure("away_mail_unconfirmed", 502) })
      mount({ emails: [priya] })
      await screen.findByText("Can you send it?")
      fireEvent.click(screen.getByRole("button", { name: /^Reply: Priya/ }))
      const box = await screen.findByRole("textbox")
      fireEvent.input(box, { target: { value: "Here it is" } })
      fireEvent.click(screen.getByRole("button", { name: "Send" }))
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Gmail didn't confirm this email was sent. Check your Sent folder before sending it again."
      )
    })

    it("knows a draft that was sent or deleted in Gmail", async () => {
      server.mail.e2 = failure("away_mail_gone", 404)
      mount({ emails: [unsent] })
      expect(await screen.findByText("No longer a draft: Sam")).toBeTruthy()
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "You are caught up."
      )
    })

    it("offers another read when Gmail cannot be reached", async () => {
      server.mail.e1 = failure("away_mail_unavailable", 503)
      mount({ emails: [priya] })
      const again = await screen.findByRole("button", {
        name: "Try again: Priya",
      })
      expect(screen.getByRole("heading").textContent).toBe(
        "One thing needs you."
      )
      server.mail.e1 = email
      fireEvent.click(again)
      expect(await screen.findByText("Can you send it?")).toBeTruthy()
    })

    it("skips an email by its place among the emails", async () => {
      mount({ actions: [reply("t1")], emails: [unsent, priya] })
      fireEvent.click(
        await screen.findByRole("button", { name: "Dismiss: Priya Raman" })
      )
      expect(await screen.findByText("Dismissed: Priya")).toBeTruthy()
      fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
      await screen.findByRole("button", { name: /^Reply: Priya/ })
      const posted = fetchDittoAPI.mock.calls
        .filter(([url]) => url === "/api/v5/home/away-digest")
        .map(([, , { body }]) => [body.choice, body.index, body.target])
      expect(posted).toEqual([
        ["skip", 1, "email"],
        ["restore", 1, "email"],
      ])
    })
  })
})
