/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import type { SessionControl } from "@/api/sessionControl"
import type { Session } from "@/api/sessions"
import RemoteControlComposer from "./RemoteControlComposer"

const mocks = vi.hoisted(() => ({
  submitSessionTurn: vi.fn(),
  interruptSessionTurn: vi.fn(),
  continueSessionInCloud: vi.fn(),
  getSessionCommands: vi.fn(),
  getSessionControl: vi.fn(),
  authUser: { uid: "test-user" } as { uid: string } | undefined,
  answerSessionPrompt: vi.fn(),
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
    getSessionControl: (...args: unknown[]) => mocks.getSessionControl(...args),
    submitSessionTurn: (...args: unknown[]) => mocks.submitSessionTurn(...args),
    interruptSessionTurn: (...args: unknown[]) =>
      mocks.interruptSessionTurn(...args),
    continueSessionInCloud: (...args: unknown[]) =>
      mocks.continueSessionInCloud(...args),
    answerSessionPrompt: (...args: unknown[]) =>
      mocks.answerSessionPrompt(...args),
  }
})
// The composer's only query is the command catalog; serve it from the mock the
// way the real hook would, keyed like useDittoQuery.
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: {
    queryKey: string | readonly unknown[] | (() => readonly unknown[])
    enabled?: boolean | (() => boolean)
  }) =>
    useQuery(() => {
      const raw =
        typeof opts.queryKey === "function" ? opts.queryKey() : opts.queryKey
      return {
        queryKey: [...(typeof raw === "string" ? [raw] : raw), "test-user"],
        queryFn: () => mocks.getSessionCommands(),
        enabled:
          typeof opts.enabled === "function"
            ? opts.enabled()
            : (opts.enabled ?? true),
        retry: false,
      }
    }),
}))
vi.mock("@/api/userContent", () => ({
  uploadFile: (...args: unknown[]) => mocks.uploadFile(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.authUser }),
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
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))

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
  control: SessionControl | (() => SessionControl),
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
        control={typeof control === "function" ? control() : control}
      />
    </QueryClientProvider>
  ))
}

const input = () =>
  screen.getByPlaceholderText(/Tell Claude Code/) as HTMLTextAreaElement

describe("RemoteControlComposer", () => {
  beforeEach(() => {
    mocks.authUser = { uid: "test-user" }
    Object.values(mocks).forEach((m) => {
      if (typeof m === "function") (m as ReturnType<typeof vi.fn>).mockReset()
    })
    mocks.uploadFile.mockResolvedValue({ fileID: "file-1" })
    mocks.getSessionCommands.mockResolvedValue({
      mode: "tui",
      commands: [
        {
          name: "compact",
          description: "Compact the conversation",
          source: "builtin",
          headless: true,
        },
        {
          name: "review-pr",
          description: "Review a pull request",
          source: "skill",
          argsHint: "<pr>",
          headless: true,
        },
        {
          name: "model",
          description: "Pick the model interactively",
          source: "builtin",
          headless: false,
        },
        {
          name: "deploy",
          description: "Deploy a preview",
          source: "custom",
          headless: true,
        },
      ],
    })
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
        { text: "read notes.txt", attachmentIds: ["file-1"], kind: "prompt" }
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
      // The server's session presence flag applies to local host sockets.
      online: false,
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
        { text: "summarize", attachmentIds: [], kind: "prompt" }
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
    expect(screen.getByTestId("remote-control-strip").textContent).toContain(
      "offline"
    )
    expect(input().value).toBe("keep going")
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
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
    ).toMatch(/Reopen this session with heyditto/)
    expect(screen.queryByTestId("remote-control-continue-cloud")).toBeNull()
  })

  it("uses session presence even when another session keeps the device online", () => {
    renderComposer({ ...localOnline, online: false })
    fireEvent.input(input(), { target: { value: "retain this draft" } })
    expect(screen.getByTestId("remote-control-strip").textContent).toContain(
      "offline"
    )
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("This session is disconnected. The device is online.")
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("retain this draft")
  })

  it("keeps draft text and attachments through offline and reconnect presence updates", () => {
    const [control, setControl] = createSignal({ ...localOnline, online: true })
    renderComposer(control)
    fireEvent.input(input(), { target: { value: "preserve on reconnect" } })
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", {
      value: [new File(["hello"], "draft.txt")],
    })
    fireEvent.change(picker)
    setControl({ ...localOnline, online: false })
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(input().value).toBe("preserve on reconnect")
    expect(screen.getByText("draft.txt")).toBeTruthy()
    setControl({ ...localOnline, online: true })
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    expect(input().value).toBe("preserve on reconnect")
    expect(screen.getByText("draft.txt")).toBeTruthy()
  })

  it("checks a failed connection without resending the retained message", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "offline",
      status: "host_offline",
      queued: false,
    })
    mocks.getSessionControl.mockResolvedValue({ ...localOnline, online: true })
    renderComposer({ ...localOnline, online: true })
    fireEvent.input(input(), { target: { value: "check before retry" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByText("Check connection")).toBeTruthy()
    )
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    fireEvent.click(screen.getByText("Check connection"))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    )
    expect(mocks.getSessionControl).toHaveBeenCalledWith(
      "external:inference-abc"
    )
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(input().value).toBe("check before retry")
    expect(screen.queryByTestId("remote-control-host-offline")).toBeNull()
  })

  it("does not fetch or write an anonymous connection check after sign-out", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "offline",
      status: "host_offline",
      queued: false,
    })
    renderComposer(localOnline)
    fireEvent.input(input(), { target: { value: "retain on sign-out" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByText("Check connection")).toBeTruthy()
    )
    mocks.authUser = undefined
    fireEvent.click(screen.getByText("Check connection"))
    await waitFor(() =>
      expect(screen.getByText("Check connection")).not.toBeDisabled()
    )
    expect(mocks.getSessionControl).not.toHaveBeenCalled()
    expect(input().value).toBe("retain on sign-out")
  })

  it.each([undefined, false])(
    "unlocks a cloud session after a fresh check with online=%s",
    async (online) => {
      const cloud: SessionControl = {
        placement: { kind: "cloud" },
        harness: "claude-code",
        online,
      }
      mocks.submitSessionTurn.mockResolvedValue({
        turnId: "cloud-offline",
        status: "host_offline",
        queued: false,
      })
      mocks.getSessionControl.mockResolvedValue(cloud)
      renderComposer(cloud)
      fireEvent.input(input(), { target: { value: "retry cloud turn" } })
      fireEvent.click(screen.getByTestId("remote-control-send"))
      await waitFor(() =>
        expect(screen.getByText("Check connection")).toBeTruthy()
      )
      expect(screen.getByTestId("remote-control-send")).toBeDisabled()
      fireEvent.click(screen.getByText("Check connection"))
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
      )
      expect(input().value).toBe("retry cloud turn")
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    }
  )

  it("consumes a queued offline turn once and explains it will run after reconnect", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "queued-offline",
      status: "host_offline",
      queued: true,
    })
    renderComposer({ ...localOnline, online: true })
    fireEvent.input(input(), { target: { value: "send exactly once" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(input().value).toBe(""))
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("Your message is queued for this session to reconnect.")
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("remote-control-continue-cloud")).toBeDisabled()
  })

  it("restores the server's queued receipt without claiming the message was unsent", () => {
    renderComposer({
      ...localOnline,
      online: false,
      lastTurn: {
        turnId: "queued-offline",
        status: "host_offline",
        queued: true,
      },
    })
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("Your message is queued for this session to reconnect.")
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).not.toContain("Your message has not been sent.")
  })

  it("does not describe a completed receipt as queued after a later disconnect", () => {
    renderComposer({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "completed", status: "finished", queued: true },
    })
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).not.toContain("Your message is queued")
    expect(
      screen.getByTestId("remote-control-continue-cloud")
    ).not.toBeDisabled()
  })

  it("does not replace a completed concurrent turn with a stale queued receipt", async () => {
    let finish: (value: {
      turnId: string
      status: string
      queued: boolean
    }) => void = () => {}
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const [control, setControl] = createSignal<SessionControl>({
      ...localOnline,
      online: true,
      lastTurn: { turnId: "previous", status: "finished" },
    })
    renderComposer(control)
    fireEvent.input(input(), { target: { value: "send exactly once" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    setControl({
      ...control(),
      lastTurn: { turnId: "concurrent", status: "finished" },
    })
    finish({ turnId: "queued-offline", status: "host_offline", queued: true })
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-host-offline")).toBeTruthy()
    )
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).not.toContain("Your message is queued")
    expect(screen.getByTestId("remote-control-host-offline")).toHaveAttribute(
      "role",
      "status"
    )
    expect(
      screen.getByTestId("remote-control-continue-cloud")
    ).not.toBeDisabled()
  })

  it.each(["my next prompt", "first prompt"])(
    "keeps newer typing %s when an earlier queued turn completes",
    async (newerText) => {
      let resolve: (value: {
        turnId: string
        status: string
        queued: boolean
      }) => void = () => {}
      mocks.submitSessionTurn.mockReturnValue(
        new Promise((done) => {
          resolve = done
        })
      )
      renderComposer({ ...localOnline, online: true })
      fireEvent.input(input(), { target: { value: "first prompt" } })
      fireEvent.click(screen.getByTestId("remote-control-send"))
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      fireEvent.input(input(), { target: { value: newerText } })
      resolve({
        turnId: "queued-offline",
        status: "host_offline",
        queued: true,
      })
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-host-offline")).toBeTruthy()
      )
      expect(input().value).toBe(newerText)
    }
  )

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

  it("opens the palette on /, lists skills and custom first, fuzzy-filters, and disables TUI-only entries when headless", async () => {
    renderComposer({ ...localOnline, mode: "headless" })
    const box = input()
    fireEvent.input(box, { target: { value: "/" } })
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-palette")).toBeTruthy()
    )
    const names = () =>
      Array.from(
        screen
          .getByTestId("remote-control-palette")
          .querySelectorAll("[role=option]")
      ).map((el) => el.getAttribute("data-testid"))
    expect(names()).toEqual([
      "remote-control-command-review-pr",
      "remote-control-command-deploy",
      "remote-control-command-compact",
      "remote-control-command-model",
    ])
    const model = screen.getByTestId("remote-control-command-model")
    expect(model.getAttribute("aria-disabled")).toBe("true")
    expect(model.textContent).toContain("Needs the TUI")

    fireEvent.input(box, { target: { value: "/rvw" } })
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-review-pr"])
    )

    // A disabled entry cannot be inserted; a plain one is inserted on Enter.
    fireEvent.input(box, { target: { value: "/mod" } })
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-model"])
    )
    fireEvent.keyDown(box, { key: "Enter" })
    expect(box.value).toBe("/mod")
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()

    // Description matches count too: "prev" hits "Deploy a preview".
    fireEvent.input(box, { target: { value: "/prev" } })
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-deploy"])
    )

    fireEvent.input(box, { target: { value: "/rvw" } })
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-review-pr"])
    )
    fireEvent.keyDown(box, { key: "Enter" })
    expect(box.value).toBe("/review-pr ")
    expect(screen.queryByTestId("remote-control-palette")).toBeNull()
  })

  it("posts a known /command as a command turn and refuses a TUI-only one while headless", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "t5",
      status: "delivered",
    })
    renderComposer({ ...localOnline, mode: "headless" })
    // The catalog must be loaded before a slash line can be recognised.
    fireEvent.input(input(), { target: { value: "/" } })
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-palette")).toBeTruthy()
    )
    fireEvent.input(input(), { target: { value: "/review-pr 42 --strict" } })
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-palette")).toBeNull()
    )
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledWith(
        "external:inference-abc",
        {
          text: "/review-pr 42 --strict",
          attachmentIds: [],
          kind: "command",
          command: { name: "review-pr", args: "42 --strict" },
        }
      )
    )
    await waitFor(() => expect(input().value).toBe(""))

    fireEvent.input(input(), { target: { value: "/model sonnet" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)

    // Unknown slash text is still a plain prompt.
    fireEvent.input(input(), { target: { value: "/whatever now" } })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenLastCalledWith(
        "external:inference-abc",
        { text: "/whatever now", attachmentIds: [], kind: "prompt" }
      )
    )
  })

  it("renders a pending prompt card and posts the chosen option", async () => {
    mocks.answerSessionPrompt.mockResolvedValue(undefined)
    renderComposer({
      ...localOnline,
      lastTurn: { turnId: "t6", status: "running" },
      pendingPrompt: {
        promptId: "p1",
        kind: "permission",
        text: "Allow Bash: bun run build?",
        options: [
          { id: "allow", label: "Allow" },
          { id: "deny", label: "Deny" },
        ],
        default: "allow",
      },
    })
    const card = screen.getByTestId("remote-control-prompt")
    expect(card.textContent).toContain("Allow Bash: bun run build?")
    expect(card.textContent).toContain("Permission")
    fireEvent.click(screen.getByTestId("remote-control-prompt-option-allow"))
    await waitFor(() =>
      expect(mocks.answerSessionPrompt).toHaveBeenCalledWith(
        "external:inference-abc",
        "p1",
        "allow"
      )
    )
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-prompt")).toBeNull()
    )
  })

  it("renders a free-text question and posts the typed answer", async () => {
    mocks.answerSessionPrompt.mockResolvedValue(undefined)
    renderComposer({
      ...localOnline,
      pendingPrompt: {
        promptId: "p2",
        kind: "question",
        text: "Which package manager should I use?",
      },
    })
    fireEvent.input(screen.getByTestId("remote-control-prompt-input"), {
      target: { value: "bun" },
    })
    fireEvent.click(screen.getByTestId("remote-control-prompt-answer"))
    await waitFor(() =>
      expect(mocks.answerSessionPrompt).toHaveBeenCalledWith(
        "external:inference-abc",
        "p2",
        "bun"
      )
    )
  })

  it("shows an inline notice when the last turn finished unsupported", () => {
    renderComposer({
      ...localOnline,
      lastTurn: {
        turnId: "t7",
        status: "unsupported",
        reason: "/model is interactive only",
      },
    })
    const notice = screen.getByTestId("remote-control-unsupported")
    expect(notice.textContent).toContain("could not run that here")
    expect(notice.textContent).toContain("/model is interactive only")
    fireEvent.click(screen.getByLabelText("Dismiss"))
    expect(screen.queryByTestId("remote-control-unsupported")).toBeNull()
  })
})

it("keeps a delivered CLI turn busy, including keyboard submission", async () => {
  renderComposer({
    ...localOnline,
    lastTurn: { turnId: "waiting", status: "delivered" },
  })
  fireEvent.input(input(), { target: { value: "second prompt" } })
  expect(screen.getByTestId("remote-control-interrupt")).toBeTruthy()
  fireEvent.keyDown(input(), { key: "Enter" })
  expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
})
it("does not offer an unsupported Channels interrupt", () => {
  const native = {
    ...session,
    metadata: {
      remoteControl: {
        sessionId: "native",
        transport: "channels",
        inference: "native",
      },
    },
  } as Session
  renderComposer(
    { ...localOnline, lastTurn: { turnId: "running", status: "running" } },
    native
  )
  expect(screen.queryByTestId("remote-control-interrupt")).toBeNull()
  expect(
    (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
  ).toBe(true)
})
