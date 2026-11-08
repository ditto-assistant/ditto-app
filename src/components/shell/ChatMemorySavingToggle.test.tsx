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

const mocks = vi.hoisted(() => ({
  setMemorySaving: vi.fn(),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
}))

const [sessions, setSessions] = createSignal<Session[]>([])
const [activeThreadId, setActiveThreadId] = createSignal<string | null>(null)

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId,
    sessions,
    applyThreadMemorySaving: (
      sessionId: string,
      memorySaving: boolean | undefined
    ) =>
      setSessions((rows) =>
        rows.map((row) =>
          row.id === sessionId ? { ...row, memorySaving } : row
        )
      ),
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/api/connectors", () => ({
  setConnectorThreadMemorySaving: (...args: unknown[]) =>
    mocks.setMemorySaving(...args),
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
    mocks.setMemorySaving.mockReset()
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

describe("ChatMemorySavingToggle re-entry", () => {
  beforeEach(() => {
    mocks.setMemorySaving.mockReset()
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
