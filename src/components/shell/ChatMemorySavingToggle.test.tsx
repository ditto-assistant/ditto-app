import { readFileSync } from "node:fs"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import ChatMemorySavingToggle from "./ChatMemorySavingToggle"

const [threadMuteFlag, setThreadMuteFlag] = createSignal(false)

const mocks = vi.hoisted(() => ({
  setMemorySaving: vi.fn(),
  setNotificationChannel: vi.fn(),
  listMutedThreads: vi.fn(),
  muteThread: vi.fn(),
  unmuteThread: vi.fn(),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
}))

// Per-account session caches. Connector session ids carry no user, so the
// same chat id can be loaded under two accounts; the fake keeps them apart
// so a write that lands in the wrong account is visible.
let currentAccount = "user-a"
const [stores, setStores] = createSignal<Record<string, Session[]>>({})
const sessions = () => stores()[currentAccount] ?? []
const sessionsOf = (account: string) => stores()[account] ?? []
const setSessions = (rows: Session[], account = currentAccount) =>
  setStores((all) => ({ ...all, [account]: rows }))
const switchAccount = (account: string) => {
  currentAccount = account
}
const [activeThreadId, setActiveThreadId] = createSignal<string | null>(null)

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId,
    sessions,
    captureThreadWriteScope: () => {
      const captured = currentAccount
      const inScope = () => currentAccount === captured
      return {
        uid: captured,
        kgID: "",
        inScope,
        patch: (sessionId: string, patch: Partial<Session>) => {
          if (!inScope()) return false
          setStores((all) => ({
            ...all,
            [captured]: (all[captured] ?? []).map((row) =>
              row.id === sessionId ? { ...row, ...patch } : row
            ),
          }))
          return true
        },
      }
    },
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: currentAccount }) }),
}))
vi.mock("@/api/connectors", () => ({
  setConnectorThreadMemorySaving: (...args: unknown[]) =>
    mocks.setMemorySaving(...args),
  setConnectorThreadNotificationChannel: (...args: unknown[]) =>
    mocks.setNotificationChannel(...args),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => threadMuteFlag,
}))
vi.mock("@/api/threadMutes", () => ({
  listMutedThreads: (...args: unknown[]) => mocks.listMutedThreads(...args),
  muteThread: (...args: unknown[]) => mocks.muteThread(...args),
  unmuteThread: (...args: unknown[]) => mocks.unmuteThread(...args),
  listThreadMuteAudit: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notifyError(...args),
}))

const ON_COPY =
  "This chat is saving to Ditto memories, and your agents can query its contents."
const OFF_COPY =
  "You can read this chat, but your agents can't search anything in it."

const telegram = (memorySaving?: boolean): Session => ({
  id: "external:telegram-ab12cd",
  type: "external",
  title: "Aurora Launch Crew",
  status: "active",
  pinned: false,
  metadata: { provider: "telegram" },
  memorySaving,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
})

const dittoChat: Session = {
  id: "sim-thread-1",
  type: "chat",
  title: "Plans",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
}

function renderToggle(session: Session) {
  setSessions([session])
  setSessions([{ ...session, memorySaving: true }], "user-b")
  setActiveThreadId(session.id)
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <TranslationProvider translations={{}} locale="en" sourceLocale="en">
        <ChatMemorySavingToggle />
      </TranslationProvider>
    </QueryClientProvider>
  ))
}

const memorySwitch = () =>
  screen.getByRole("switch", { name: "Save to Ditto memories" })

describe("ChatMemorySavingToggle", () => {
  beforeEach(() => {
    currentAccount = "user-a"
    setThreadMuteFlag(false)
    setStores({})
    mocks.setMemorySaving.mockReset()
    mocks.listMutedThreads.mockReset()
    mocks.muteThread.mockReset()
    mocks.unmuteThread.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.notifyError.mockReset()
  })
  afterEach(cleanup)

  it("renders nothing for a Ditto chat", () => {
    renderToggle(dittoChat)
    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.queryByText("Save to Ditto memories")).toBeNull()
  })

  it("renders nothing for an external thread without a connector", () => {
    renderToggle({ ...telegram(), metadata: { source: "mcp" } })
    expect(screen.queryByRole("switch")).toBeNull()
  })

  it("reads an absent memorySaving as on", () => {
    renderToggle(telegram(undefined))
    expect(memorySwitch()).toBeChecked()
    expect(screen.getByText(ON_COPY)).toBeTruthy()
  })

  it("shows the off copy when saving is off", () => {
    renderToggle(telegram(false))
    expect(memorySwitch()).not.toBeChecked()
    expect(screen.getByText(OFF_COPY)).toBeTruthy()
  })

  it("turns saving off optimistically and confirms nothing was deleted", async () => {
    let resolve!: (value: unknown) => void
    mocks.setMemorySaving.mockReturnValue(
      new Promise((done) => {
        resolve = done
      })
    )
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())

    await waitFor(() => expect(screen.getByText(OFF_COPY)).toBeTruthy())
    expect(mocks.setMemorySaving).toHaveBeenCalledWith(
      "external:telegram-ab12cd",
      false,
      { uid: "user-a" }
    )
    resolve({
      ok: {
        sessionId: "external:telegram-ab12cd",
        memorySaving: false,
        catchUpQueued: false,
      },
    })
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "This chat is no longer saving to Ditto memories. Nothing was deleted."
      )
    )
    expect(memorySwitch()).not.toBeChecked()
  })

  it("mentions the catch-up when turning saving back on queued one", async () => {
    mocks.setMemorySaving.mockResolvedValue({
      ok: {
        sessionId: "external:telegram-ab12cd",
        memorySaving: true,
        catchUpQueued: true,
      },
    })
    renderToggle(telegram(false))
    fireEvent.click(memorySwitch())
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "Memory saving is back on. Ditto is catching up on messages from while it was off."
      )
    )
    expect(mocks.setMemorySaving).toHaveBeenCalledWith(
      "external:telegram-ab12cd",
      true,
      { uid: "user-a" }
    )
    expect(memorySwitch()).toBeChecked()
  })

  it("uses the short confirmation when no catch-up was queued", async () => {
    mocks.setMemorySaving.mockResolvedValue({
      ok: {
        sessionId: "external:telegram-ab12cd",
        memorySaving: true,
        catchUpQueued: false,
      },
    })
    renderToggle(telegram(false))
    fireEvent.click(memorySwitch())
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "Memory saving is back on."
      )
    )
  })

  it("rolls back and reports through the error helper when the request fails", async () => {
    const failure = new Error("not a connected chat")
    let resolve!: (value: unknown) => void
    mocks.setMemorySaving.mockReturnValue(
      new Promise((done) => {
        resolve = done
      })
    )
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())
    await waitFor(() => expect(memorySwitch()).not.toBeChecked())

    resolve({ err: failure })
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled())
    expect(mocks.notifyError.mock.calls[0][0]).toBe(failure)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    await waitFor(() => expect(memorySwitch()).toBeChecked())
    expect(screen.getByText(ON_COPY)).toBeTruthy()
  })
})

describe("ChatMemorySavingToggle notification channel", () => {
  beforeEach(() => {
    currentAccount = "user-a"
    setThreadMuteFlag(false)
    setStores({})
    mocks.setNotificationChannel.mockReset()
    mocks.notifyError.mockReset()
  })
  afterEach(cleanup)
  const channelSwitch = () =>
    screen.getByRole("switch", { name: "Notification channel" })

  it("marks the chat and leaves memory saving alone", async () => {
    mocks.setNotificationChannel.mockResolvedValue({
      ok: { sessionId: "external:telegram-ab12cd", notificationChannel: true },
    })
    renderToggle(telegram(true))
    expect(channelSwitch()).not.toBeChecked()
    fireEvent.click(channelSwitch())
    await waitFor(() => expect(channelSwitch()).toBeChecked())
    expect(mocks.setNotificationChannel).toHaveBeenCalledWith(
      "external:telegram-ab12cd",
      true,
      { uid: "user-a" }
    )
    expect(memorySwitch()).toBeChecked()
    expect(sessionsOf("user-b")[0]?.notificationChannel).toBeUndefined()
  })

  it("goes back when the request fails", async () => {
    mocks.setNotificationChannel.mockResolvedValue({ err: new Error("no") })
    renderToggle({ ...telegram(true), notificationChannel: true })
    fireEvent.click(channelSwitch())
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled())
    await waitFor(() => expect(channelSwitch()).toBeChecked())
  })
})

describe("ChatMemorySavingToggle re-entry", () => {
  beforeEach(() => {
    currentAccount = "user-a"
    setThreadMuteFlag(false)
    setStores({})
    mocks.setMemorySaving.mockReset()
    mocks.listMutedThreads.mockReset()
    mocks.muteThread.mockReset()
    mocks.unmuteThread.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.notifyError.mockReset()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
  })

  it("ignores a second toggle while the first is still cancelling reads", async () => {
    // Hold the first toggle in its query-cancellation await, before its
    // mutation starts: the window where both calls would capture the same
    // previous value and the second could roll back over the first.
    let releaseCancel: () => void = () => {}
    const held = new Promise<void>((done) => {
      releaseCancel = done
    })
    vi.spyOn(QueryClient.prototype, "cancelQueries").mockReturnValue(held)
    mocks.setMemorySaving.mockResolvedValue({
      ok: {
        sessionId: "external:telegram-ab12cd",
        memorySaving: false,
        catchUpQueued: false,
      },
    })
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())
    fireEvent.click(memorySwitch())
    releaseCancel()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledTimes(1))
    expect(mocks.setMemorySaving).toHaveBeenCalledTimes(1)
    expect(sessions()[0]?.memorySaving).toBe(false)
  })
})

describe("ChatMemorySavingToggle account scope", () => {
  beforeEach(() => {
    currentAccount = "user-a"
    setThreadMuteFlag(false)
    setStores({})
    mocks.setMemorySaving.mockReset()
    mocks.listMutedThreads.mockReset()
    mocks.muteThread.mockReset()
    mocks.unmuteThread.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.notifyError.mockReset()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
  })

  const ok = (memorySaving: boolean) => ({
    ok: {
      sessionId: "external:telegram-ab12cd",
      memorySaving,
      catchUpQueued: false,
    },
  })

  it("does not repaint another account's copy when a late success lands", async () => {
    let answer: (value: unknown) => void = () => {}
    mocks.setMemorySaving.mockReturnValue(
      new Promise((done) => {
        answer = done
      })
    )
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries")
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())
    await waitFor(() => expect(mocks.setMemorySaving).toHaveBeenCalledTimes(1))
    expect(mocks.setMemorySaving.mock.calls[0]?.[2]).toMatchObject({
      uid: "user-a",
    })
    switchAccount("user-b")
    answer(ok(false))
    await waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(sessionsOf("user-b")[0]?.memorySaving).toBe(true)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    // Only the initiating account's cache is marked stale, without a refetch.
    expect(invalidate).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["sessions", "", "user-a"],
        refetchType: "none",
      })
    )
  })

  it("does not roll back over another account's copy when the request fails", async () => {
    let fail: (value: unknown) => void = () => {}
    mocks.setMemorySaving.mockReturnValue(
      new Promise((done) => {
        fail = done
      })
    )
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())
    await waitFor(() => expect(mocks.setMemorySaving).toHaveBeenCalledTimes(1))
    // B's copy reads Off, its own real state.
    setSessions([{ ...telegram(), memorySaving: false }], "user-b")
    switchAccount("user-b")
    fail({ err: new Error("network") })
    // Wait for the toggle to settle (the switch re-enables in `finally`),
    // so the rollback has run before B's copy is checked.
    const settled = (el: HTMLElement) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-disabled") !== "true" &&
      !el.hasAttribute("data-disabled")
    await waitFor(() => expect(settled(memorySwitch())).toBe(true))
    expect(sessionsOf("user-b")[0]?.memorySaving).toBe(false)
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("abandons the toggle when the account changes while reads are cancelled", async () => {
    let releaseCancel: () => void = () => {}
    vi.spyOn(QueryClient.prototype, "cancelQueries").mockReturnValue(
      new Promise<void>((done) => {
        releaseCancel = done
      })
    )
    renderToggle(telegram(true))
    fireEvent.click(memorySwitch())
    switchAccount("user-b")
    releaseCancel()
    await new Promise((done) => setTimeout(done, 20))
    expect(mocks.setMemorySaving).not.toHaveBeenCalled()
    expect(sessionsOf("user-a")[0]?.memorySaving).toBe(true)
    expect(sessionsOf("user-b")[0]?.memorySaving).toBe(true)
  })
})

describe("ChatMemorySavingToggle thread mute controls", () => {
  beforeEach(() => {
    currentAccount = "user-a"
    setThreadMuteFlag(true)
    setStores({})
    mocks.setMemorySaving.mockReset()
    mocks.listMutedThreads.mockReset()
    mocks.muteThread.mockReset()
    mocks.unmuteThread.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.notifyError.mockReset()
  })
  afterEach(cleanup)

  it.each([telegram(), dittoChat])(
    "waits for mute status before offering actions for $type chats",
    async (session) => {
      const request = Promise.withResolvers<{ err: Error }>()
      mocks.listMutedThreads
        .mockReturnValueOnce(request.promise)
        .mockResolvedValue({
          ok: [{ sessionId: session.id, active: true, scope: "until_revoked" }],
        })
      renderToggle(session)
      const expectUnavailable = () => {
        expect(
          screen.queryByRole("button", { name: /^(Mute|Snooze 24h|Unmute)$/ })
        ).toBeNull()
        expect(screen.queryByText(/^Silence this chat/)).toBeNull()
      }
      await waitFor(() => expect(mocks.listMutedThreads).toHaveBeenCalledOnce())
      expectUnavailable()
      expect(screen.getByRole("status")).toHaveTextContent("Loading…")
      request.resolve({ err: new Error("Unavailable") })
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't load threads."
      )
      expectUnavailable()
      const retry = screen.getByRole("button", {
        name: "Retry loading Muted threads",
      })
      retry.focus()
      expect(fireEvent.keyDown(retry, { key: "Enter", repeat: true })).toBe(
        false
      )
      fireEvent.click(retry, { detail: 0 })
      expect(
        await screen.findByRole("button", { name: "Unmute" })
      ).toBeVisible()
      expect(screen.getByText("Mute chat")).toHaveFocus()
      expect(mocks.muteThread).not.toHaveBeenCalled()
      expect(mocks.unmuteThread).not.toHaveBeenCalled()
    }
  )

  it("lets mute actions wrap before they squeeze the chat description", async () => {
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    renderToggle(dittoChat)
    const button = await screen.findByRole("button", { name: "Mute" })
    const row = button.closest(".settings-row")!
    const style = document.createElement("style")
    style.textContent = readFileSync(
      "src/components/shell/ConversationContext.css",
      "utf8"
    )
    document.head.append(style)
    try {
      expect(getComputedStyle(row).flexWrap).toBe("wrap")
      const copy = row.querySelector(".settings-row-copy")!
      expect(getComputedStyle(copy).flexBasis).toBe("16rem")
    } finally {
      style.remove()
    }
  })

  it("shows Mute and Snooze 24h controls when thread_mute flag is enabled", async () => {
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    mocks.muteThread.mockResolvedValue({
      ok: {
        mutedThread: {
          sessionId: "external:telegram-ab12cd",
          source: "telegram",
          scope: "until_revoked",
          active: true,
          mutedBy: "user",
          changedAt: "2026-12-08T18:00:00Z",
        },
        auditId: "audit-1",
      },
    })

    renderToggle(telegram(true))

    const muteBtn = await screen.findByRole("button", { name: "Mute" })
    expect(screen.getByRole("button", { name: "Snooze 24h" })).toBeTruthy()
    fireEvent.click(muteBtn)

    await waitFor(() =>
      expect(mocks.muteThread).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "external:telegram-ab12cd",
          source: "telegram",
          scope: "until_revoked",
        }),
        { uid: "user-a" }
      )
    )
  })

  it("shows Unmute when the connected thread is actively muted", async () => {
    mocks.listMutedThreads.mockResolvedValue({
      ok: [
        {
          sessionId: "external:telegram-ab12cd",
          source: "telegram",
          scope: "until_revoked",
          active: true,
          mutedBy: "user",
          changedAt: "2026-12-08T18:00:00Z",
        },
      ],
    })
    mocks.unmuteThread.mockResolvedValue({
      ok: {
        sessionId: "external:telegram-ab12cd",
        unmuted: true,
        auditId: "audit-2",
      },
    })

    renderToggle(telegram(false))

    const unmuteBtn = await screen.findByRole("button", { name: "Unmute" })
    fireEvent.click(unmuteBtn)

    await waitFor(() =>
      expect(mocks.unmuteThread).toHaveBeenCalledWith(
        "external:telegram-ab12cd",
        undefined,
        { uid: "user-a" }
      )
    )
  })

  it("shows Mute and Snooze 24h controls for a Ditto agent chat thread when flag is enabled", async () => {
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    mocks.muteThread.mockResolvedValue({
      ok: {
        mutedThread: {
          sessionId: "sim-thread-1",
          source: "ditto",
          scope: "until_revoked",
          active: true,
          mutedBy: "user",
          changedAt: "2026-12-08T18:00:00Z",
        },
        auditId: "audit-3",
      },
    })

    renderToggle(dittoChat)

    expect(screen.queryByRole("switch")).toBeNull()
    const muteBtn = await screen.findByRole("button", { name: "Mute" })
    fireEvent.click(muteBtn)

    await waitFor(() =>
      expect(mocks.muteThread).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "sim-thread-1",
          source: "ditto",
          scope: "until_revoked",
        }),
        { uid: "user-a" }
      )
    )
  })
})
