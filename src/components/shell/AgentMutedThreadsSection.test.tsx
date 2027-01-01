import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AgentMutedThreadsSection } from "./AgentMutedThreadsSection"

const [flagOn, setFlagOn] = createSignal(false)

const mocks = vi.hoisted(() => ({
  listMutedThreads: vi.fn(),
  muteThread: vi.fn(),
  unmuteThread: vi.fn(),
  listThreadMuteAudit: vi.fn(),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => flagOn,
}))
vi.mock("@/api/threadMutes", () => ({
  listMutedThreads: (...args: unknown[]) => mocks.listMutedThreads(...args),
  muteThread: (...args: unknown[]) => mocks.muteThread(...args),
  unmuteThread: (...args: unknown[]) => mocks.unmuteThread(...args),
  listThreadMuteAudit: (...args: unknown[]) =>
    mocks.listThreadMuteAudit(...args),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notifyError(...args),
}))

function renderSection(isMain = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <TranslationProvider translations={{}} locale="en" sourceLocale="en">
        <AgentMutedThreadsSection isMain={isMain} />
      </TranslationProvider>
    </QueryClientProvider>
  ))
}

describe("AgentMutedThreadsSection", () => {
  beforeEach(() => {
    setFlagOn(false)
    mocks.listMutedThreads.mockReset()
    mocks.muteThread.mockReset()
    mocks.unmuteThread.mockReset()
    mocks.listThreadMuteAudit.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.notifyError.mockReset()
  })

  afterEach(cleanup)

  it("renders nothing when thread_mute flag is off", () => {
    renderSection(true)
    expect(screen.queryByTestId("agent-muted-threads")).toBeNull()
    expect(mocks.listMutedThreads).not.toHaveBeenCalled()
  })

  it("renders nothing for non-main agents even when flag is on", () => {
    setFlagOn(true)
    renderSection(false)
    expect(screen.queryByTestId("agent-muted-threads")).toBeNull()
  })

  it.each([
    ["Muted threads", "No muted threads.", "Couldn't load threads."],
    [
      "Audit",
      "No audit entries yet.",
      "Something went wrong. Please try again.",
    ],
  ])(
    "shows %s as empty only after a successful retry",
    async (name, empty, error) => {
      setFlagOn(true)
      const audit = name === "Audit"
      const load = audit ? mocks.listThreadMuteAudit : mocks.listMutedThreads
      const failed = Promise.withResolvers<{ err: Error }>()
      mocks.listMutedThreads.mockResolvedValue({ ok: [] })
      load.mockResolvedValue({ ok: [] }).mockReturnValueOnce(failed.promise)
      renderSection()
      if (audit) {
        await screen.findByText("No muted threads.")
        fireEvent.click(screen.getByRole("button", { name: "Audit" }))
      }
      await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
      expect(screen.queryByText(empty)).toBeNull()
      expect(screen.getByRole("status")).toHaveTextContent("Loading…")
      failed.resolve({ err: new Error("Unavailable") })
      expect(await screen.findByRole("alert")).toHaveTextContent(error)
      expect(screen.queryByText(empty)).toBeNull()
      fireEvent.click(
        screen.getByRole("button", { name: `Retry loading ${name}` })
      )
      expect(await screen.findByText(empty)).toBeVisible()
      expect(load).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole("alert")).toBeNull()
    }
  )

  it("wraps translated mute actions and the heading at narrow widths", () => {
    setFlagOn(true)
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    renderSection()
    const mute = screen.getByRole("button", { name: "Mute" })
    const actions = mute.parentElement
    expect(actions?.parentElement).toHaveClass("flex-wrap", "wrap-anywhere")
    expect(actions).toHaveClass("flex-wrap")
    fireEvent.click(mute)
    flush()
    const submit = screen.getByRole("button", { name: "Mute thread" })
    expect(submit.parentElement).toHaveClass("flex-wrap", "wrap-anywhere")
  })

  it.each(["Audit", "Mute"])("toggles %s only once per Enter press", (name) => {
    setFlagOn(true)
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    mocks.listThreadMuteAudit.mockResolvedValue({ ok: [] })
    renderSection(true)
    const button = screen.getByRole("button", { name })
    const enter = (repeat: boolean) => {
      if (fireEvent.keyDown(button, { key: "Enter", repeat }))
        fireEvent.click(button)
      flush()
    }
    enter(false)
    expect(button).toHaveAttribute("aria-expanded", "true")
    enter(true)
    expect(button).toHaveAttribute("aria-expanded", "true")
    fireEvent.keyUp(button, { key: "Enter" })
    enter(false)
    expect(button).toHaveAttribute("aria-expanded", "false")
    expect(mocks.muteThread).not.toHaveBeenCalled()
  })

  it("lists muted threads and allows immediate unmute", async () => {
    setFlagOn(true)
    mocks.listMutedThreads.mockResolvedValue({
      ok: [
        {
          sessionId: "muted:github:acme/repo#42",
          source: "github",
          sourceThreadId: "acme/repo#42",
          label: "GitHub deploy noise",
          scope: "until_revoked",
          active: true,
          mutedBy: "agent",
          changedAt: "2026-12-08T18:00:00Z",
        },
      ],
    })
    mocks.unmuteThread.mockResolvedValue({
      ok: {
        sessionId: "muted:github:acme/repo#42",
        unmuted: true,
        auditId: "audit-2",
      },
    })

    renderSection(true)

    await waitFor(() =>
      expect(screen.getByText("GitHub deploy noise")).toBeTruthy()
    )

    fireEvent.click(
      screen.getByRole("button", { name: "Unmute GitHub deploy noise" })
    )

    await waitFor(() =>
      expect(mocks.unmuteThread).toHaveBeenCalledWith(
        "muted:github:acme/repo#42",
        undefined,
        { uid: "user-a" }
      )
    )
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "Thread unmuted. Future messages and notifications will resume immediately."
      )
    )
  })

  it("submits a new mute from the agent panel and opens sanitized audit view", async () => {
    setFlagOn(true)
    mocks.listMutedThreads.mockResolvedValue({ ok: [] })
    mocks.muteThread.mockResolvedValue({
      ok: {
        mutedThread: {
          sessionId: "muted:slack:C999:1730000000.000100",
          source: "slack",
          sourceThreadId: "C999:1730000000.000100",
          label: "CI alerts",
          scope: "until_revoked",
          active: true,
          mutedBy: "user",
          changedAt: "2026-12-08T18:00:00Z",
        },
        auditId: "audit-1",
      },
    })
    mocks.listThreadMuteAudit.mockResolvedValue({
      ok: [
        {
          id: "audit-1",
          sessionId: "muted:slack:C999:1730000000.000100",
          source: "slack",
          sourceThreadId: "C999:1730000000.000100",
          action: "muted",
          scope: "until_revoked",
          actor: "user",
          createdAt: "2026-12-08T18:00:00Z",
        },
      ],
    })

    renderSection(true)
    await waitFor(() =>
      expect(screen.getByTestId("agent-muted-threads")).toBeTruthy()
    )

    fireEvent.click(screen.getByRole("button", { name: "Mute" }))
    const threadInput = await screen.findByLabelText("Thread ID")
    fireEvent.input(threadInput, {
      target: { value: "C999:1730000000.000100" },
    })
    fireEvent.input(await screen.findByLabelText("Thread label"), {
      target: { value: "CI alerts" },
    })
    await waitFor(() => {
      const btn = screen.getByRole("button", {
        name: "Mute thread",
      }) as HTMLButtonElement
      expect(btn.disabled).toBe(false)
    })
    fireEvent.click(screen.getByRole("button", { name: "Mute thread" }))

    await waitFor(() =>
      expect(mocks.muteThread).toHaveBeenCalledWith(
        expect.objectContaining({
          source: "slack",
          sourceThreadId: "C999:1730000000.000100",
          label: "CI alerts",
          scope: "until_revoked",
        }),
        { uid: "user-a" }
      )
    )

    fireEvent.click(screen.getByRole("button", { name: "Audit" }))
    await waitFor(() =>
      expect(screen.getByTestId("agent-muted-threads-audit")).toBeTruthy()
    )
    await waitFor(() =>
      expect(screen.getByText(/C999:1730000000\.000100/)).toBeTruthy()
    )
  })
})
