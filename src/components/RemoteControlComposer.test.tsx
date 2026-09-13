/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionControl } from "@/api/sessionControl"
import type { Session } from "@/api/sessions"
import RemoteControlComposer from "./RemoteControlComposer"

const mocks = vi.hoisted(() => ({
  submitSessionTurn: vi.fn(),
  interruptSessionTurn: vi.fn(),
  continueSessionInCloud: vi.fn(),
  uploadFile: vi.fn(),
  touchSession: vi.fn(),
  setActiveThreadId: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  toast: {
    error: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock("@/api/sessionControl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/sessionControl")>()
  return {
    ...actual,
    submitSessionTurn: (...args: unknown[]) => mocks.submitSessionTurn(...args),
    interruptSessionTurn: (...args: unknown[]) =>
      mocks.interruptSessionTurn(...args),
    continueSessionInCloud: (...args: unknown[]) =>
      mocks.continueSessionInCloud(...args),
  }
})
vi.mock("@/api/userContent", () => ({
  uploadFile: (...args: unknown[]) => mocks.uploadFile(...args),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    touchSession: mocks.touchSession,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))
vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))
vi.mock("sonner-solid", () => ({ toast: mocks.toast }))

const localOnline: SessionControl = {
  placement: { kind: "local", hostId: "laptop" },
  host: {
    id: "laptop",
    name: "MacBook Pro",
    kind: "cli",
    online: true,
    lastSeenAt: null,
  },
  harness: "claude-code",
  mode: "tui",
}

const session = {
  id: "external:inference-abc",
  type: "external",
  title: "Fix the login redirect loop",
  status: "active",
  pinned: false,
  metadata: {
    inference: {
      session: "abc",
      harness: "claude-code",
      teleport: { capsuleId: "cap-1", generation: 3 },
    },
  },
  createdAt: "2026-04-30T09:00:00.000Z",
  updatedAt: "2026-04-30T09:00:00.000Z",
} as unknown as Session

function renderComposer(
  control: SessionControl,
  s: Session | undefined = session
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <RemoteControlComposer
        threadId="external:inference-abc"
        session={s}
        control={control}
      />
    </QueryClientProvider>
  ))
}

const input = () =>
  screen.getByPlaceholderText(/Tell Claude Code/) as HTMLTextAreaElement

describe("RemoteControlComposer", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => {
      if (typeof m === "function") (m as ReturnType<typeof vi.fn>).mockReset()
    })
    mocks.uploadFile.mockResolvedValue({ fileID: "file-1" })
  })

  it("shows the host strip for a local placement and posts a turn with uploaded attachments", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "t1",
      status: "delivered",
    })
    renderComposer(localOnline)
    expect(screen.getByTestId("remote-control-strip").textContent).toContain(
      "Controlling MacBook Pro"
    )
    expect(screen.getByTestId("remote-control-strip").textContent).toContain(
      "TUI"
    )

    const file = new File(["hello"], "notes.txt", { type: "text/plain" })
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", { value: [file] })
    fireEvent.change(picker)
    expect(screen.getByText("notes.txt")).toBeTruthy()

    fireEvent.input(input(), { target: { value: "read notes.txt" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))

    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledWith(
        "external:inference-abc",
        { text: "read notes.txt", attachmentIds: ["file-1"] }
      )
    )
    expect(mocks.uploadFile).toHaveBeenCalledWith(file, "remote-control")
    await waitFor(() => expect(input().value).toBe(""))
    expect(mocks.touchSession).toHaveBeenCalledWith("external:inference-abc")
  })

  it("labels a cloud placement and sends without a host", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "t2",
      status: "delivered",
    })
    renderComposer({
      placement: { kind: "cloud", executionRef: "x" },
      harness: "codex",
      mode: "headless",
    })
    expect(screen.getByTestId("remote-control-strip").textContent).toContain(
      "Controlling Ditto Code"
    )
    fireEvent.input(
      screen.getByPlaceholderText(/Tell Codex/) as HTMLTextAreaElement,
      { target: { value: "summarize" } }
    )
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledWith(
        "external:inference-abc",
        { text: "summarize", attachmentIds: [] }
      )
    )
  })

  it("offers Interrupt while a turn is running", async () => {
    mocks.interruptSessionTurn.mockResolvedValue(undefined)
    renderComposer({
      ...localOnline,
      lastTurn: { turnId: "t3", status: "running" },
    })
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledWith(
        "external:inference-abc"
      )
    )
  })

  it("on host_offline shows the notice and continues in the cloud from the capsule", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "t4",
      status: "host_offline",
    })
    mocks.continueSessionInCloud.mockResolvedValue({
      threadId: "external:inference-cloud",
    })
    renderComposer(localOnline)
    fireEvent.input(input(), { target: { value: "keep going" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-host-offline")).toBeTruthy()
    )
    fireEvent.click(screen.getByTestId("remote-control-continue-cloud"))
    await waitFor(() =>
      expect(mocks.continueSessionInCloud).toHaveBeenCalledWith("cap-1", {
        prompt: "keep going",
        harness: "claude-code",
      })
    )
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(
      "external:inference-cloud"
    )
  })

  it("explains how to teleport when the offline session has no capsule", () => {
    renderComposer(
      { ...localOnline, host: { ...localOnline.host!, online: false } },
      { ...session, metadata: { inference: { session: "abc" } } } as Session
    )
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toMatch(/Teleport this session/)
    expect(screen.queryByTestId("remote-control-continue-cloud")).toBeNull()
  })

  it("locks with the Hero pill on a 402", async () => {
    const { RemoteControlTierError } = await import("@/api/sessionControl")
    mocks.submitSessionTurn.mockRejectedValue(new RemoteControlTierError())
    renderComposer(localOnline)
    fireEvent.input(input(), { target: { value: "do it" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-tier-lock")).toBeTruthy()
    )
    expect(
      screen.getByTestId("remote-control-tier-lock").textContent
    ).toContain("Hero")
    fireEvent.click(screen.getByText("Upgrade"))
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
    expect(mocks.requestSettings).toHaveBeenCalled()
  })
})
