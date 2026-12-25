import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import type { EagerUpload } from "@/api/eagerUploads"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { webcrypto } from "node:crypto"
import { DittoHTTPError } from "@/types/errors"
import type { SessionControl } from "@/api/sessionControl"
import type { Session } from "@/api/sessions"
import {
  noRemoteSessionCapabilities,
  type RemoteSessionControl,
} from "@/api/remoteSessionAccess"
import type {
  RemoteSessionController,
  RemoteSessionScope,
} from "@/hooks/useRemoteSession"
import {
  cancelDraftWrites,
  clearAllLocalDrafts,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import RemoteControlComposer from "./RemoteControlComposer"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "test-user" },
  api: "https://pr-test-api.heyditto.ai",
  submitSessionTurn: vi.fn(),
  interruptSessionTurn: vi.fn(),
  continueSessionInCloud: vi.fn(),
  getSessionCommands: vi.fn(),
  checkConnection: vi.fn(),
  answerSessionPrompt: vi.fn(),
  uploadFile: vi.fn(),
  touchSession: vi.fn(),
  setActiveThreadId: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  fileErrorNotification: vi.fn(),
  afterStage: undefined as (() => void) | undefined,
  rejectRestore: false,
  deliveryMode: "queue" as "queue" | "steer",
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
vi.mock("@/api/eagerUploads", () => ({
  uploadEagerFile: (...args: unknown[]) => mocks.uploadFile(...args),
}))
vi.mock("@/hooks/useRemoteAttachments", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/useRemoteAttachments")>()
  return {
    ...actual,
    useRemoteAttachments: (
      ...args: Parameters<typeof actual.useRemoteAttachments>
    ) => {
      const files = actual.useRemoteAttachments(...args)
      return {
        ...files,
        restore: (...args: Parameters<typeof files.restore>) =>
          mocks.rejectRestore ? false : files.restore(...args),
        stage: async (...stageArgs: Parameters<typeof files.stage>) => {
          const result = await files.stage(...stageArgs)
          if (mocks.afterStage) queueMicrotask(mocks.afterStage)
          return result
        },
      }
    },
  }
})
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => mocks.api,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser as User,
    accountScopedStateVersion: () => 1,
  }),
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
vi.mock("@/hooks/useRemoteControlDeliveryPreference", () => ({
  useRemoteControlDeliveryPreference: () => ({
    ready: () => true,
    mode: () => mocks.deliveryMode,
    isPending: () => false,
    setMode: vi.fn(),
  }),
}))
vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))
vi.mock("@/lib/errors/errorInbox", () => ({
  fileErrorNotification: (...args: unknown[]) =>
    mocks.fileErrorNotification(...args),
  userFacingErrorFromEntry: vi.fn(),
}))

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
const blobReceipt: EagerUpload = {
  contentId: "62a0b3c9-50a6-44bd-a755-ff1a772106e1",
  hash: "a".repeat(64),
  storageKey: "qa/blob",
  url: "https://storage.example.test/qa",
  mime: "image/png",
  size: 3,
  deduped: false,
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
  s: Session | undefined = session,
  access?: () => Pick<
    RemoteSessionControl,
    "capabilities" | "permissionReason"
  >,
  scopeActive: () => boolean = () => true,
  viewControl?: () => SessionControl,
  queryBacked = false,
  scopeOverride?: () => RemoteSessionScope
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  function Probe() {
    const scope: RemoteSessionScope = {
      threadId: "external:inference-abc",
      controlId: "abc",
      graphKgId: "",
      user: mocks.authUser as User,
      accountVersion: 1,
      generation: 1,
    }
    // Match the production controller's scope-fenced plain async writes.
    // Query v6 actions would entangle unrelated scope/receipt updates in this
    // fixture even though the production remote controller deliberately avoids them.
    function pendingWrite<T, A extends unknown[]>(
      run: (...args: A) => Promise<T>
    ) {
      const [pending, setPending] = createSignal(false)
      return {
        get isPending() {
          return pending()
        },
        async mutate(...args: A) {
          setPending(true)
          flush()
          try {
            return await run(...args)
          } finally {
            setPending(false)
            flush()
          }
        },
      }
    }
    const submit = pendingWrite((params: unknown) =>
      mocks.submitSessionTurn(scope.threadId, params)
    )
    const interrupt = pendingWrite(() =>
      mocks.interruptSessionTurn(scope.threadId)
    )
    const answer = pendingWrite((params: { promptId: string; value: string }) =>
      mocks.answerSessionPrompt(scope.threadId, params.promptId, params.value)
    )
    const catalog = useQuery(() => ({
      queryKey: ["composer-test-commands"],
      queryFn: () => mocks.getSessionCommands(),
    }))
    const queriedControl = useQuery(() => ({
      queryKey: ["composer-test-control"],
      queryFn: async () => ({ generation: scope.generation, control }),
      initialData: { generation: scope.generation, control },
      enabled: queryBacked,
      staleTime: Infinity,
    }))
    const [accessOpen, setAccessOpen] = createSignal(false)
    const remote = {
      scope: () => scopeOverride?.() ?? scope,
      isCurrent: (candidate: RemoteSessionScope) =>
        candidate === (scopeOverride?.() ?? scope) && scopeActive(),
      control: (): RemoteSessionControl => ({
        ...(scopeOverride?.() ?? scope),
        ...(queryBacked
          ? untrackedQueryData(queriedControl)!.control
          : (viewControl?.() ?? control)),
        capabilities: {
          canPrompt: true,
          canManageAccess: true,
          canInterrupt: true,
          canRunCommands: true,
          canAnswerPrompts: true,
          canContinueInCloud: true,
        },
        permissionReason: "owner",
        ...access?.(),
      }),
      submitting: () => submit.isPending,
      interrupting: () => interrupt.isPending,
      answering: () => answer.isPending,
      pending: () =>
        submit.isPending || interrupt.isPending || answer.isPending,
      submit: (params: unknown) => submit.mutate(params),
      interrupt: () => interrupt.mutate(),
      answer: (promptId: string, value: string) =>
        answer.mutate({ promptId, value }),
      catalog: () => untrackedQueryData(catalog),
      query: { isPending: false, isError: false },
      gone: () => false,
      refetch: vi.fn(),
      checkConnection: (...args: unknown[]) => mocks.checkConnection(...args),
      accessOpen,
      setAccessOpen,
      grants: () => [],
      grantsQuery: { isPending: false, isError: false, refetch: vi.fn() },
      grant: vi.fn(),
      revoke: vi.fn(),
    } as unknown as RemoteSessionController
    return (
      <RemoteControlComposer
        threadId={(scopeOverride?.() ?? scope).threadId}
        session={s}
        remote={remote}
      />
    )
  }
  const rendered = render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  return { ...rendered, client }
}

const input = () =>
  screen.getByPlaceholderText(/Tell Claude Code/) as HTMLTextAreaElement

beforeEach(() => {
  cancelDraftWrites()
  clearAllLocalDrafts()
  mocks.afterStage = undefined
  mocks.rejectRestore = false
  const locks = new Map<string, Promise<unknown>>()
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, _options: unknown, run: () => unknown) => {
        const result = (locks.get(name) ?? Promise.resolve()).then(run)
        locks.set(
          name,
          result.catch(() => undefined)
        )
        return result
      },
    },
  })
  Object.defineProperty(crypto, "subtle", {
    configurable: true,
    value: webcrypto.subtle,
  })
  mocks.api = "https://pr-test-api.heyditto.ai"
})

describe("RemoteControlComposer", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => {
      if (typeof m === "function") (m as ReturnType<typeof vi.fn>).mockReset()
    })
    mocks.uploadFile.mockResolvedValue(blobReceipt)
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

  it("uses session connectivity while the shared device remains online", async () => {
    renderComposer({ ...localOnline, online: false })
    fireEvent.input(input(), { target: { value: "keep this draft" } })
    flush()
    const banner = screen.getByTestId("remote-control-host-offline")
    expect(banner.getAttribute("role")).toBe("status")
    expect(banner.textContent).toContain(
      "This session is disconnected. The device is online."
    )
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("keep this draft")
  })

  it.each(["owner", "granted"] as const)(
    "distinguishes a closed %s session from lost access and retains its draft",
    async (permissionReason) => {
      const [view, setView] = createSignal<SessionControl>(localOnline)
      const [canPrompt, setCanPrompt] = createSignal(true)
      const closed: SessionControl = {
        ...localOnline,
        online: false,
        status: "closed",
        host: { ...localOnline.host!, online: false },
      }
      mocks.checkConnection.mockResolvedValue(closed)
      renderComposer(
        localOnline,
        session,
        () => ({
          permissionReason,
          capabilities: {
            ...noRemoteSessionCapabilities,
            canPrompt: canPrompt(),
          },
        }),
        () => true,
        view
      )
      fireEvent.input(input(), { target: { value: "keep this unsent draft" } })
      setView(closed)
      setCanPrompt(false)
      flush()
      expect(screen.getByTestId("remote-control-closed")).toHaveTextContent(
        "This coding session is closed."
      )
      expect(screen.getByTestId("remote-control-closed")).toHaveTextContent(
        "Reopen it with heyditto on the device to reconnect."
      )
      expect(
        screen.queryByText("Your access to this session has changed.")
      ).toBeNull()
      expect(screen.queryByRole("button", { name: "Check access" })).toBeNull()
      expect(screen.getByTestId("remote-control-send")).toBeDisabled()
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
      fireEvent.click(screen.getByRole("button", { name: "Check connection" }))
      await waitFor(() =>
        expect(mocks.checkConnection).toHaveBeenCalledTimes(1)
      )
      expect(input().value).toBe("keep this unsent draft")
      expect(
        readLocalDraft({
          uid: "test-user",
          accountVersion: 1,
          agentID: "remote-control:external:inference-abc",
          kgID: "",
          localOnly: true,
        })?.prompt
      ).toBe("keep this unsent draft")
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      setView(localOnline)
      setCanPrompt(true)
      flush()
      expect(screen.queryByTestId("remote-control-closed")).toBeNull()
      expect(input().value).toBe("keep this unsent draft")
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    }
  )

  it("keeps a closed unshared session behind the access gate", () => {
    renderComposer(
      { ...localOnline, online: false, status: "closed" },
      session,
      () => ({
        capabilities: { ...noRemoteSessionCapabilities },
        permissionReason: "not_shared",
      })
    )
    expect(screen.queryByTestId("remote-control-closed")).toBeNull()
    expect(
      screen.getByTestId("remote-control-permission-denied")
    ).toHaveTextContent(
      "The session owner has not shared remote control with you."
    )
    expect(screen.getByRole("button", { name: "Check access" })).toBeTruthy()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
  })

  it("does not suggest device recovery for a closed cloud session", () => {
    renderComposer(
      {
        ...localOnline,
        online: false,
        status: "closed",
        placement: { kind: "cloud", executionRef: "cloud" },
      },
      session,
      () => ({
        capabilities: { ...noRemoteSessionCapabilities },
        permissionReason: "owner",
      })
    )
    const status = screen.getByTestId("remote-control-closed")
    expect(status).toHaveTextContent("This coding session is closed.")
    expect(status).not.toHaveTextContent(
      "Reopen it with heyditto on the device"
    )
  })

  it("retains a failed session's marker through A → B → A and checks without resending", async () => {
    const a: RemoteSessionScope = {
      threadId: "external:inference-abc",
      controlId: "abc",
      graphKgId: "",
      user: mocks.authUser as User,
      accountVersion: 1,
      generation: 1,
    }
    const b: RemoteSessionScope = {
      ...a,
      controlId: "other",
      threadId: "other",
      generation: 2,
    }
    const [scope, setScope] = createSignal(a)
    const [view, setView] = createSignal<SessionControl>(localOnline)
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "offline",
      status: "host_offline",
      queued: false,
    })
    renderComposer(
      localOnline,
      session,
      undefined,
      () => true,
      view,
      false,
      scope
    )
    fireEvent.input(input(), { target: { value: "not accepted" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(
        screen.getByTestId("remote-control-host-offline").textContent
      ).toContain("Your message has not been sent.")
    )
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    )
    setScope(b)
    setView({ ...localOnline, online: false })
    flush()
    setScope(a)
    setView(localOnline)
    flush()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(input().value).toBe("not accepted")
    mocks.checkConnection.mockResolvedValue({ ...localOnline, online: true })
    fireEvent.click(screen.getByRole("button", { name: "Check connection" }))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    )
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(input().value).toBe("not accepted")
    expect(mocks.checkConnection).toHaveBeenCalledTimes(1)
  })

  it("does not mistake an advertised host FIFO for offline send admission", () => {
    renderComposer({ ...localOnline, online: false }, session, () => ({
      permissionReason: "owner",
      capabilities: {
        ...noRemoteSessionCapabilities,
        canPrompt: true,
        promptDelivery: {
          queue: true,
          steer: true,
          interrupt: true,
          nativeScheduling: false,
        },
      },
    }))
    fireEvent.input(input(), { target: { value: "keep until connected" } })
    flush()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("keep until connected")
  })

  it("clears only the same session's failure after a real offline-to-online transition", async () => {
    const [view, setView] = createSignal<SessionControl>(localOnline)
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "offline",
      status: "host_offline",
      queued: false,
    })
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "retry deliberately" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    )
    setView({ ...localOnline, online: false })
    flush()
    setView({ ...localOnline, online: true })
    flush()
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("consumes accepted reconnect work once and keeps an unsent newer draft", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "accepted",
      status: "host_offline",
      queued: true,
    })
    renderComposer(localOnline)
    fireEvent.input(input(), {
      target: { value: "accepted in reconnect queue" },
    })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(input().value).toBe(""))
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain(
      "Your message was accepted. Check the session before resending."
    )
    expect(screen.getByTestId("remote-control-continue-cloud")).toBeDisabled()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("keeps Stop available while an offline connection check is pending", async () => {
    let finish!: (value: SessionControl) => void
    mocks.checkConnection.mockReturnValue(
      new Promise<SessionControl>((resolve) => {
        finish = resolve
      })
    )
    mocks.interruptSessionTurn.mockResolvedValue(undefined)
    renderComposer({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "running", status: "running" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Check connection" }))
    flush()
    expect(screen.getByTestId("remote-control-interrupt")).not.toBeDisabled()
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    finish({ ...localOnline, online: false })
  })

  it("does not keep a local failure marker after an external cloud placement change", async () => {
    const [view, setView] = createSignal<SessionControl>(localOnline)
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "offline",
      status: "host_offline",
      queued: false,
    })
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "preserve through handoff" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-host-offline")).toBeTruthy()
    )
    setView({
      ...localOnline,
      placement: { kind: "cloud", executionRef: "cloud" },
      host: undefined,
    })
    flush()
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    expect(input().value).toBe("preserve through handoff")
    expect(mocks.checkConnection).not.toHaveBeenCalled()
  })

  it("retains accepted queued work when the connection subsequently drops", async () => {
    const [view, setView] = createSignal<SessionControl>(localOnline)
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "accepted",
      status: "queued",
      queued: true,
    })
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "already accepted" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(input().value).toBe(""))
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "accepted", status: "queued", queued: true },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("Your message is queued for this session.")
    expect(screen.getByTestId("remote-control-continue-cloud")).toBeDisabled()
  })

  it("reports a refused cloud send and preserves the draft", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "refused",
      status: "host_offline",
      queued: false,
    })
    renderComposer({
      ...localOnline,
      placement: { kind: "cloud", executionRef: "cloud" },
      host: undefined,
    })
    fireEvent.input(input(), { target: { value: "keep cloud draft" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        "Your message was not sent. Check the connection and try again."
      )
    )
    expect(input().value).toBe("keep cloud draft")
  })

  it("does not let a cloud refusal mark a later online local session offline", async () => {
    const [view, setView] = createSignal<SessionControl>({
      ...localOnline,
      placement: { kind: "cloud", executionRef: "cloud" },
      host: undefined,
    })
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "refused-cloud",
      status: "host_offline",
      queued: false,
    })
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "keep this draft" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalled())
    setView(localOnline)
    flush()
    expect(input().value).toBe("keep this draft")
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
  })

  it("does not apply a delayed cloud refusal to a new local placement", async () => {
    const [view, setView] = createSignal<SessionControl>({
      ...localOnline,
      placement: { kind: "cloud", executionRef: "cloud" },
      host: undefined,
    })
    let refuse!: (value: {
      turnId: string
      status: "host_offline"
      queued: false
    }) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => {
        refuse = resolve
      })
    )
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "keep delayed draft" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(mocks.submitSessionTurn).toHaveBeenCalled())
    setView(localOnline)
    flush()
    refuse({ turnId: "delayed-cloud", status: "host_offline", queued: false })
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalled())
    expect(input().value).toBe("keep delayed draft")
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
  })

  it("does not assign a hostless refusal to another hostless placement", async () => {
    const [view, setView] = createSignal<SessionControl>({
      ...localOnline,
      placement: { kind: "local" },
    })
    let refuse!: (value: {
      turnId: string
      status: "host_offline"
      queued: false
    }) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => {
        refuse = resolve
      })
    )
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "keep hostless draft" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(mocks.submitSessionTurn).toHaveBeenCalled())
    setView({ ...localOnline, placement: { kind: "local" } })
    flush()
    refuse({ turnId: "hostless", status: "host_offline", queued: false })
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalled())
    expect(input().value).toBe("keep hostless draft")
    expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
  })

  it("does not call a refused draft queued when another turn is queued", async () => {
    const view = {
      ...localOnline,
      lastTurn: { turnId: "other", status: "queued", queued: true },
    } as SessionControl
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "refused",
      status: "host_offline",
      queued: false,
    })
    renderComposer(view)
    fireEvent.input(input(), { target: { value: "unsent draft" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() =>
      expect(
        screen.getByTestId("remote-control-host-offline").textContent
      ).toContain("Your message has not been sent.")
    )
    expect(input().value).toBe("unsent draft")
    expect(screen.getByTestId("remote-control-continue-cloud")).toBeDisabled()
  })

  it("retains a queued receipt across other turns until its own turn leaves the queue", async () => {
    const [view, setView] = createSignal<SessionControl>({
      ...localOnline,
      lastTurn: { turnId: "prior", status: "finished" },
    })
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "accepted",
      status: "queued",
      queued: true,
    })
    renderComposer(localOnline, session, undefined, () => true, view)
    fireEvent.input(input(), { target: { value: "accepted message" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    await waitFor(() => expect(input().value).toBe(""))
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "other", status: "finished" },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain(
      "Your message was accepted. Check the session before resending."
    )
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "accepted", status: "queued", queued: true },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("Your message is queued for this session.")
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "accepted", status: "unknown" },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain(
      "Your message was accepted. Check the session before resending."
    )
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "later", status: "finished" },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain(
      "Your message was accepted. Check the session before resending."
    )
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "accepted", status: "finished" },
    })
    flush()
    setView({
      ...localOnline,
      online: false,
      lastTurn: { turnId: "later", status: "finished" },
    })
    flush()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).not.toContain(
      "Your message was accepted. Check the session before resending."
    )
  })

  it("does not evict an earlier offline failure after visiting 129 other sessions", async () => {
    const first: RemoteSessionScope = {
      threadId: "external:inference-abc",
      controlId: "abc",
      graphKgId: "",
      user: mocks.authUser as User,
      accountVersion: 1,
      generation: 1,
    }
    const [scope, setScope] = createSignal(first)
    mocks.submitSessionTurn.mockImplementation(async () => ({
      turnId: `offline-${scope().controlId}`,
      status: "host_offline",
      queued: false,
    }))
    renderComposer(
      localOnline,
      session,
      undefined,
      () => true,
      undefined,
      false,
      scope
    )
    for (let index = 0; index < 130; index++) {
      setScope(
        index === 0
          ? first
          : {
              ...first,
              controlId: `session-${index}`,
              threadId: `thread-${index}`,
              generation: index + 1,
            }
      )
      flush()
      fireEvent.input(input(), { target: { value: `unsent-${index}` } })
      flush()
      fireEvent.click(screen.getByTestId("remote-control-send"))
      await waitFor(
        () =>
          expect(
            screen.getByTestId("remote-control-host-offline")
          ).toBeTruthy(),
        { interval: 1 }
      )
    }
    setScope(first)
    flush()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(input().value).toBe("unsent-0")
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(130)
  }, 15000)

  it("requires a fresh check for an evicted offline session without losing its draft", async () => {
    const first: RemoteSessionScope = {
      threadId: "external:inference-abc",
      controlId: "abc",
      graphKgId: "",
      user: mocks.authUser as User,
      accountVersion: 1,
      generation: 1,
    }
    const [scope, setScope] = createSignal(first)
    mocks.submitSessionTurn.mockImplementation(async () => ({
      turnId: `offline-${scope().controlId}`,
      status: "host_offline",
      queued: false,
    }))
    renderComposer(
      localOnline,
      session,
      undefined,
      () => true,
      undefined,
      false,
      scope
    )
    for (let index = 0; index < 257; index++) {
      setScope(
        index === 0
          ? first
          : {
              ...first,
              controlId: `overflow-${index}`,
              threadId: `overflow-thread-${index}`,
              generation: index + 1,
            }
      )
      flush()
      fireEvent.input(input(), { target: { value: `overflow-draft-${index}` } })
      flush()
      fireEvent.click(screen.getByTestId("remote-control-send"))
      await waitFor(
        () =>
          expect(
            screen.getByTestId("remote-control-host-offline")
          ).toBeTruthy(),
        { interval: 1 }
      )
    }

    setScope(first)
    flush()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(
      screen.getByTestId("remote-control-host-offline").textContent
    ).toContain("Check this session's connection before sending.")
    expect(input().value).toBe("overflow-draft-0")
    mocks.checkConnection.mockResolvedValue({ ...localOnline, online: true })
    fireEvent.click(screen.getByRole("button", { name: "Check connection" }))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-send")).not.toBeDisabled()
    )
    expect(input().value).toBe("overflow-draft-0")

    setScope({
      ...first,
      controlId: "unknown",
      threadId: "unknown",
      generation: 300,
    })
    flush()
    expect(screen.getByTestId("remote-control-send")).toBeDisabled()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(257)
  }, 30000)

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
    flush()
    expect(screen.getByText("notes.txt")).toBeTruthy()

    fireEvent.input(input(), { target: { value: "read notes.txt" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()

    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledWith(
        "external:inference-abc",
        {
          text: "read notes.txt",
          attachmentIds: [blobReceipt.contentId],
          attachments: [{ id: blobReceipt.contentId, name: "notes.txt" }],
          kind: "prompt",
        }
      )
    )
    expect(mocks.uploadFile).toHaveBeenCalledWith(file, {
      user: mocks.authUser,
      signal: expect.any(AbortSignal),
    })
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
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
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
    flush()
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
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-host-offline")).toBeTruthy()
    )
    fireEvent.click(screen.getByTestId("remote-control-continue-cloud"))
    flush()
    await waitFor(() =>
      expect(mocks.continueSessionInCloud).toHaveBeenCalledWith(
        "cap-1",
        {
          prompt: "keep going",
          harness: "claude-code",
        },
        mocks.authUser
      )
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

  it("locks with the Hero pill on a 402", async () => {
    const { RemoteControlTierError } = await import("@/api/sessionControl")
    mocks.submitSessionTurn.mockRejectedValue(new RemoteControlTierError())
    renderComposer(localOnline)
    fireEvent.input(input(), { target: { value: "do it" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-tier-lock")).toBeTruthy()
    )
    expect(
      screen.getByTestId("remote-control-tier-lock").textContent
    ).toContain("Hero")
    fireEvent.click(screen.getByText("Upgrade"))
    flush()
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
    expect(mocks.requestSettings).toHaveBeenCalled()
  })

  it("opens the palette on /, lists skills and custom first, fuzzy-filters, and disables TUI-only entries when headless", async () => {
    renderComposer({ ...localOnline, mode: "headless" })
    const box = input()
    fireEvent.input(box, { target: { value: "/" } })
    flush()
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
    flush()
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-review-pr"])
    )

    // A disabled entry cannot be inserted; a plain one is inserted on Enter.
    fireEvent.input(box, { target: { value: "/mod" } })
    flush()
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-model"])
    )
    fireEvent.keyDown(box, { key: "Enter" })
    flush()
    expect(box.value).toBe("/mod")
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()

    // Description matches count too: "prev" hits "Deploy a preview".
    fireEvent.input(box, { target: { value: "/prev" } })
    flush()
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-deploy"])
    )

    fireEvent.input(box, { target: { value: "/rvw" } })
    flush()
    await waitFor(() =>
      expect(names()).toEqual(["remote-control-command-review-pr"])
    )
    fireEvent.keyDown(box, { key: "Enter" })
    flush()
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
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-palette")).toBeTruthy()
    )
    fireEvent.input(input(), { target: { value: "/review-pr 42 --strict" } })
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-palette")).toBeNull()
    )
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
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
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)

    // Unknown slash text is still a plain prompt.
    fireEvent.input(input(), { target: { value: "/whatever now" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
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
    flush()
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
    flush()
    fireEvent.click(screen.getByTestId("remote-control-prompt-answer"))
    flush()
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
    flush()
    expect(screen.queryByTestId("remote-control-unsupported")).toBeNull()
  })
})

it("keeps a delivered CLI turn busy, including keyboard submission", async () => {
  renderComposer({
    ...localOnline,
    lastTurn: { turnId: "waiting", status: "delivered" },
  })
  fireEvent.input(input(), { target: { value: "second prompt" } })
  flush()
  expect(screen.getByTestId("remote-control-interrupt")).toBeTruthy()
  fireEvent.keyDown(input(), { key: "Enter" })
  flush()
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

it.each(["cli", "channels"])(
  "keeps unknown %s receipts pending without losing supported Stop",
  async (transport) => {
    const native =
      transport === "channels"
        ? ({
            ...session,
            metadata: {
              remoteControl: {
                sessionId: "native",
                transport: "channels",
                inference: "native",
              },
            },
          } as Session)
        : session
    renderComposer(
      { ...localOnline, lastTurn: { turnId: "future", status: "unknown" } },
      native
    )
    fireEvent.input(input(), { target: { value: "keep pending draft" } })
    flush()
    const sendButton = screen.queryByTestId(
      "remote-control-send"
    ) as HTMLButtonElement | null
    expect(sendButton === null || sendButton.disabled).toBe(true)
    expect(
      screen.getByText("Waiting for the host to confirm this message's status.")
    ).toBeTruthy()
    fireEvent.keyDown(input(), { key: "Enter" })
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    if (transport === "cli") {
      fireEvent.click(screen.getByTestId("remote-control-interrupt"))
      flush()
      await waitFor(() =>
        expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
      )
    } else expect(screen.queryByTestId("remote-control-interrupt")).toBeNull()
    expect(input().value).toBe("keep pending draft")
  }
)

it("retains the same draft, caret, focus and textarea when control is revoked", async () => {
  const [access, setAccess] = createSignal<
    Pick<RemoteSessionControl, "capabilities" | "permissionReason">
  >({
    capabilities: { ...noRemoteSessionCapabilities, canPrompt: true },
    permissionReason: "granted",
  })
  const view = renderComposer(localOnline, session, access)
  const field = input()
  fireEvent.input(field, { target: { value: "Keep this unsent draft" } })
  flush()
  field.focus()
  field.setSelectionRange(5, 5)
  view.container.scrollTop = 137
  expect(
    readLocalDraft({
      uid: "test-user",
      accountVersion: 1,
      agentID: "remote-control:external:inference-abc",
      kgID: "",
      localOnly: true,
    })?.prompt
  ).toBe("Keep this unsent draft")
  const removed: Node[] = []
  const observer = new MutationObserver((records) => {
    for (const record of records) removed.push(...record.removedNodes)
  })
  observer.observe(view.container, { childList: true, subtree: true })
  setAccess({
    capabilities: { ...noRemoteSessionCapabilities },
    permissionReason: "not_shared",
  })
  flush()
  await waitFor(() => expect(field.readOnly).toBe(true))
  await Promise.resolve()
  observer.disconnect()
  expect(input()).toBe(field)
  expect(field.value).toBe("Keep this unsent draft")
  expect(field.selectionStart).toBe(5)
  expect(document.activeElement).toBe(field)
  expect(view.container.scrollTop).toBe(137)
  expect(removed.some((node) => node === field || node.contains(field))).toBe(
    false
  )
  expect(
    (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
  ).toBe(true)
  expect(
    screen.getByTestId("remote-control-permission-denied").textContent
  ).toContain("not shared")
  expect(screen.queryByTestId("remote-control-host-offline")).toBeNull()
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
})

it("does not clear newly retyped identical text after an older send succeeds", async () => {
  let finish!: (value: unknown) => void
  mocks.submitSessionTurn.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  renderComposer(localOnline)
  fireEvent.input(input(), { target: { value: "same prompt" } })
  flush()
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  await waitFor(() => expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1))
  fireEvent.input(input(), { target: { value: "" } })
  flush()
  fireEvent.input(input(), { target: { value: "same prompt" } })
  flush()
  finish({ turnId: "finished", status: "delivered" })
  await waitFor(() => expect(mocks.touchSession).toHaveBeenCalled())
  expect(
    readLocalDraft({
      uid: "test-user",
      accountVersion: 1,
      agentID: "remote-control:external:inference-abc",
      kgID: "",
      localOnly: true,
    })?.prompt
  ).toBe("same prompt")
  expect(input().value).toBe("same prompt")
})

it("keeps invalid trusted-terminal input as a draft and hides owner-only controls", async () => {
  renderComposer(
    {
      ...localOnline,
      pendingPrompt: {
        promptId: "permission",
        kind: "permission",
        text: "Permission",
      },
    },
    session,
    () => ({
      capabilities: { ...noRemoteSessionCapabilities, canPrompt: true },
      permissionReason: "granted",
    })
  )
  fireEvent.input(input(), { target: { value: "  /compact" } })
  flush()
  expect(
    (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
  ).toBe(true)
  expect(input().value).toBe("  /compact")
  expect(screen.queryByTestId("remote-control-palette")).toBeNull()
  expect(screen.queryByTestId("remote-control-prompt")).toBeNull()
  expect(screen.queryByText("Remote control access")).toBeNull()
  expect(
    (screen.getByLabelText("Attach files") as HTMLButtonElement).disabled
  ).toBe(true)
  fireEvent.keyDown(input(), { key: "Enter" })
  flush()
  expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
})

it("keeps failed submissions and raw backend details out of the user-facing notice", async () => {
  mocks.submitSessionTurn.mockRejectedValue({
    status: 403,
    code: "session_prompt_denied",
    message: "PRIVATE_BACKEND_SENTINEL",
  })
  renderComposer(localOnline)
  fireEvent.input(input(), { target: { value: "Retain denied draft" } })
  flush()
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
  expect(input().value).toBe("Retain denied draft")
  const facing = mocks.fileErrorNotification.mock.calls[0][0]
  expect(
    JSON.stringify({ title: facing.title, message: facing.message })
  ).not.toContain("PRIVATE_BACKEND_SENTINEL")
})

it("does not restore an ordinary Ditto-chat draft into terminal input", () => {
  const scope = {
    uid: "test-user",
    accountVersion: 1,
    agentID: "external:inference-abc",
    kgID: "",
  }
  expect(
    writeLocalDraft(scope, {
      prompt: "Private Ditto compose intent",
      updatedAt: Date.now(),
    })
  ).toBe(true)
  expect(readLocalDraft(scope)?.prompt).toBe("Private Ditto compose intent")
  renderComposer(localOnline)
  expect(input().value).toBe("")
})

it("tells same-named files apart and keeps focus after removing them", async () => {
  renderComposer(localOnline)
  const picker = document.getElementById(
    "remote-control-file-input"
  ) as HTMLInputElement
  Object.defineProperty(picker, "files", {
    value: [new File(["one"], "image.png"), new File(["two!"], "image.png")],
  })
  fireEvent.change(picker)
  flush()
  const press = (name: string) => {
    const button = screen.getByRole("button", { name })
    button.focus()
    fireEvent.click(button)
    flush()
  }
  press("Remove image.png (1 of 2)")
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Remove image.png"
    )
  )
  press("Remove image.png")
  await waitFor(() => expect(document.activeElement === input()).toBe(true))
})

it("rechecks owner attachment permission after a held upload", async () => {
  const [owner, setOwner] = createSignal(true)
  let finish!: (value: EagerUpload) => void
  mocks.uploadFile.mockReturnValue(
    new Promise<EagerUpload>((resolve) => {
      finish = resolve
    })
  )
  renderComposer(localOnline, session, () => ({
    capabilities: owner()
      ? {
          canPrompt: true,
          canManageAccess: true,
          canInterrupt: true,
          canRunCommands: true,
          canAnswerPrompts: true,
          canContinueInCloud: true,
        }
      : { ...noRemoteSessionCapabilities, canPrompt: true },
    permissionReason: owner() ? "owner" : "granted",
  }))
  const picker = document.getElementById(
    "remote-control-file-input"
  ) as HTMLInputElement
  Object.defineProperty(picker, "files", {
    value: [new File(["private"], "owner.txt")],
  })
  fireEvent.change(picker)
  flush()
  fireEvent.input(input(), { target: { value: "Keep my draft" } })
  flush()
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalled())
  setOwner(false)
  flush()
  finish(blobReceipt)
  await waitFor(() =>
    expect(screen.getByTestId("remote-control-send").textContent).toContain(
      "Send"
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  expect(input().value).toBe("Keep my draft")
  expect(screen.getByText("owner.txt")).toBeTruthy()
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "Remove attachments to send text to this session"
  )
  expect(
    screen.getByTestId("remote-control-attachment-restriction").textContent
  ).toContain("Remove attachments")
  expect(
    (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
  ).toBe(true)
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "Remove owner.txt" }))
  flush()
  expect(input().value).toBe("Keep my draft")
  expect(
    (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
  ).toBe(false)
})

it("does not surface a stale Stop failure after the viewed scope changed", async () => {
  const [active, setActive] = createSignal(true)
  let reject!: (error: Error) => void
  mocks.interruptSessionTurn.mockReturnValue(
    new Promise<void>((_resolve, fail) => {
      reject = fail
    })
  )
  renderComposer(
    { ...localOnline, lastTurn: { turnId: "running", status: "running" } },
    session,
    undefined,
    active
  )
  fireEvent.click(screen.getByTestId("remote-control-interrupt"))
  flush()
  await waitFor(() => expect(mocks.interruptSessionTurn).toHaveBeenCalled())
  setActive(false)
  flush()
  reject(new Error("old session interrupt failed"))
  await waitFor(() =>
    expect(
      (screen.getByTestId("remote-control-interrupt") as HTMLButtonElement)
        .disabled
    ).toBe(false)
  )
  expect(mocks.fileErrorNotification).not.toHaveBeenCalled()
})

describe("blob-backed remote input", () => {
  const mirror = () =>
    readLocalDraft({
      uid: "test-user",
      accountVersion: 1,
      agentID: "remote-control:external:inference-abc",
      kgID: "",
      localOnly: true,
    })
  const select = (...files: File[]) => {
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: files,
    })
    fireEvent.change(picker)
    flush()
  }
  const send = () => fireEvent.click(screen.getByTestId("remote-control-send"))
  beforeEach(() => {
    mocks.uploadFile.mockReset().mockResolvedValue(blobReceipt)
    mocks.submitSessionTurn.mockReset().mockResolvedValue({
      turnId: "blob-turn",
      status: "delivered",
    })
    mocks.getSessionCommands.mockResolvedValue({ mode: "tui", commands: [] })
  })

  it("waits for every file and retries only failed uploads before one native submission", async () => {
    const a = new File(["a"], "a.png", { type: "image/png" })
    const b = new File(["b"], "b.png", { type: "image/png" })
    const second = {
      ...blobReceipt,
      contentId: "1caa950d-d595-4f39-8276-b44f3ff9f005",
    }
    let fail = true
    mocks.uploadFile.mockImplementation(async (file: File) => {
      if (file === b && fail) throw new Error("upload failed")
      return file === a ? blobReceipt : second
    })
    renderComposer(localOnline)
    select(a, b)
    fireEvent.input(input(), { target: { value: "compare both" } })
    flush()
    send()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("compare both")
    expect(mirror()?.meta?.attachments?.map((file) => file.name)).toEqual([
      "a.png",
      "b.png",
    ])
    fail = false
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.uploadFile.mock.calls.map(([file]) => file.name)).toEqual([
      "a.png",
      "b.png",
      "b.png",
    ])
    expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
      text: "compare both",
      attachmentIds: [blobReceipt.contentId, second.contentId],
      attachments: [
        { id: blobReceipt.contentId, name: "a.png" },
        { id: second.contentId, name: "b.png" },
      ],
    })
    await waitFor(() => expect(input().value).toBe(""))
    expect(mirror()).toBeNull()
  })

  it("retains staged IDs after native admission fails without uploading them twice", async () => {
    mocks.submitSessionTurn.mockRejectedValueOnce(new Error("admission failed"))
    renderComposer(localOnline)
    select(new File(["image"], "diagram.png", { type: "image/png" }))
    fireEvent.input(input(), { target: { value: "inspect diagram" } })
    flush()
    send()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(input().value).toBe("inspect diagram")
    expect(screen.getByText("diagram.png")).toBeTruthy()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
    )
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(mocks.submitSessionTurn.mock.calls[1][1]).toEqual(
      mocks.submitSessionTurn.mock.calls[0][1]
    )
  })

  it("does not submit a snapshot after the selected files change during an upload", async () => {
    let finish!: (receipt: EagerUpload) => void
    mocks.uploadFile.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    renderComposer(localOnline)
    select(new File(["a"], "old.png"))
    fireEvent.input(input(), { target: { value: "review files" } })
    flush()
    send()
    await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1))
    select(new File(["b"], "new.png"))
    finish(blobReceipt)
    await waitFor(() =>
      expect(mocks.toast.message).toHaveBeenCalledWith(
        "Attachments changed. Review and send again."
      )
    )
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(mirror()?.meta?.attachments?.map((file) => file.name)).toEqual([
      "old.png",
      "new.png",
    ])
    expect(input().value).toBe("review files")
  })

  it("rechecks selected-file revision after awaiting a ready upload batch", async () => {
    renderComposer(localOnline)
    select(new File(["old"], "staged.png"))
    fireEvent.input(input(), { target: { value: "review current selection" } })
    flush()
    mocks.afterStage = () => select(new File(["new"], "not-staged.png"))
    send()
    await waitFor(() =>
      expect(mocks.toast.message).toHaveBeenCalledWith(
        "Attachments changed. Review and send again."
      )
    )
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(mirror()?.meta?.attachments?.map((file) => file.name)).toEqual([
      "staged.png",
      "not-staged.png",
    ])
    expect(input().value).toBe("review current selection")
  })

  it("keeps reselected files and newer text when an older delivered receipt arrives", async () => {
    let finish!: (result: unknown) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    renderComposer(localOnline)
    const file = new File(["same image"], "same.png")
    select(file)
    fireEvent.input(input(), { target: { value: "old text" } })
    flush()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    fireEvent.click(screen.getByRole("button", { name: "Remove same.png" }))
    flush()
    select(file)
    fireEvent.input(input(), { target: { value: "new text" } })
    flush()
    finish({ turnId: "old", status: "delivered" })
    await waitFor(() => expect(mocks.touchSession).toHaveBeenCalled())
    expect(input().value).toBe("new text")
    expect(screen.getByText("same.png")).toBeTruthy()
    expect(mirror()?.prompt).toBe("new text")
    expect(mirror()?.meta?.attachments?.map((file) => file.name)).toEqual([
      "same.png",
    ])
  })

  it("restores file names as reattachment requests and fences a disposed receipt", async () => {
    let finish!: (result: unknown) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    const old = renderComposer(localOnline)
    select(new File(["private bytes"], "restore.png", { type: "image/png" }))
    fireEvent.input(input(), { target: { value: "restore my draft" } })
    flush()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(JSON.stringify(mirror())).not.toContain(blobReceipt.contentId)
    expect(JSON.stringify(mirror())).not.toContain(blobReceipt.url)
    old.unmount()
    renderComposer(localOnline)
    expect(mirror()?.prompt).toBe("restore my draft")
    expect(mirror()?.meta?.attachments?.[0].name).toBe("restore.png")
    expect(input().value).toBe("restore my draft")
    expect(screen.getByText("Reattach")).toBeTruthy()
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    fireEvent.input(input(), { target: { value: "new mounted draft" } })
    flush()
    finish({ turnId: "disposed", status: "delivered" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mirror()?.prompt).toBe("new mounted draft")
    expect(mirror()?.meta?.attachments?.[0].name).toBe("restore.png")
    expect(input().value).toBe("new mounted draft")
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  })

  it("blocks cloud continuation while selected attachments cannot be carried", () => {
    renderComposer({
      ...localOnline,
      host: { ...localOnline.host!, online: false },
    })
    select(new File(["image"], "local.png"))
    fireEvent.input(input(), { target: { value: "keep both" } })
    flush()
    expect(
      (screen.getByTestId("remote-control-continue-cloud") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(
      screen.getByText("Remove attachments before continuing in the cloud.")
    ).toBeTruthy()
    fireEvent.click(screen.getByTestId("remote-control-continue-cloud"))
    flush()
    expect(mocks.continueSessionInCloud).not.toHaveBeenCalled()
    expect(mocks.uploadFile).not.toHaveBeenCalled()
    expect(mirror()?.prompt).toBe("keep both")
    expect(mirror()?.meta?.attachments?.[0].name).toBe("local.png")
  })

  it("keeps granted text-only sends working without upload permission", async () => {
    renderComposer(localOnline, session, () => ({
      capabilities: { ...noRemoteSessionCapabilities, canPrompt: true },
      permissionReason: "granted",
    }))
    fireEvent.input(input(), { target: { value: "trusted plain text" } })
    flush()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1]).toEqual({
      text: "trusted plain text",
      attachmentIds: [],
      kind: "prompt",
    })
    expect(mocks.uploadFile).not.toHaveBeenCalled()
  })

  it("submits a long Unicode prompt intact alongside its file", async () => {
    renderComposer(localOnline)
    const text = "Screenshot context 🖼️\n".repeat(4096) + "last line"
    select(new File(["image"], "long-context.png"))
    fireEvent.input(input(), { target: { value: text } })
    flush()
    expect(mirror()?.prompt).toBe(text)
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1].text).toBe(text)
    expect(mocks.submitSessionTurn.mock.calls[0][1].attachmentIds).toEqual([
      blobReceipt.contentId,
    ])
  })

  it.each(["delivered", "queued"])(
    "restores an admitted %s message only after explicit action on a failed host receipt",
    async (status) => {
      mocks.submitSessionTurn.mockResolvedValue({
        turnId: "host-failed",
        status,
      })
      const [control, setControl] = createSignal<SessionControl>(localOnline)
      renderComposer(localOnline, session, undefined, () => true, control)
      select(new File(["image"], "retry.png"))
      fireEvent.input(input(), { target: { value: "inspect this image" } })
      flush()
      send()
      await waitFor(() => expect(input().value).toBe(""))
      expect(screen.queryByText("retry.png")).toBeNull()
      setControl({
        ...localOnline,
        lastTurn: {
          turnId: "host-failed",
          status: "failed",
          reason: "PRIVATE_SIGNED_URL_SENTINEL",
        },
      })
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-failed")).toBeTruthy()
      )
      expect(input().value).toBe("")
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      expect(document.body.textContent).not.toContain(
        "PRIVATE_SIGNED_URL_SENTINEL"
      )
      expect(
        JSON.stringify(mocks.fileErrorNotification.mock.calls)
      ).not.toContain("PRIVATE_SIGNED_URL_SENTINEL")
      fireEvent.click(screen.getByTestId("remote-control-restore-failed"))
      flush()
      expect(input().value).toBe("inspect this image")
      expect(screen.getByText("retry.png")).toBeTruthy()
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      expect(mirror()?.prompt).toBe("inspect this image")
      expect(mirror()?.meta?.attachments?.[0].name).toBe("retry.png")
      mocks.submitSessionTurn.mockResolvedValue({
        turnId: "retry",
        status: "delivered",
      })
      send()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
      )
      expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
      expect(mocks.submitSessionTurn.mock.calls[1][1].attachmentIds).toEqual([
        blobReceipt.contentId,
      ])
    }
  )

  it.each(["text", "file", "both"])(
    "keeps newer %s data when an older admitted message later fails",
    async (kind) => {
      let finish!: (receipt: unknown) => void
      mocks.submitSessionTurn.mockReturnValue(
        new Promise((resolve) => (finish = resolve))
      )
      const [control, setControl] = createSignal<SessionControl>(localOnline)
      renderComposer(localOnline, session, undefined, () => true, control)
      select(new File(["old"], "old.png"))
      fireEvent.input(input(), { target: { value: "old body" } })
      flush()
      send()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      const newerText = kind === "file" ? "" : "new body"
      fireEvent.input(input(), { target: { value: newerText } })
      flush()
      if (kind !== "text") select(new File(["new"], "new.png"))
      const field = input()
      field.focus()
      field.setSelectionRange(
        Math.min(3, newerText.length),
        Math.min(3, newerText.length)
      )
      finish({ turnId: "old-turn", status: "delivered" })
      await waitFor(() => expect(screen.queryByText("old.png")).toBeNull())
      setControl({
        ...localOnline,
        lastTurn: { turnId: "old-turn", status: "failed" },
      })
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-failed")).toBeTruthy()
      )
      expect(
        (
          screen.getByTestId(
            "remote-control-restore-failed"
          ) as HTMLButtonElement
        ).disabled
      ).toBe(true)
      fireEvent.click(screen.getByTestId("remote-control-restore-failed"))
      flush()
      expect(input()).toBe(field)
      expect(field.value).toBe(newerText)
      expect(field.selectionStart).toBe(Math.min(3, newerText.length))
      expect(document.activeElement).toBe(field)
      if (kind !== "text") expect(screen.getByText("new.png")).toBeTruthy()
      expect(mirror()?.prompt).toBe(newerText)
      expect(
        (mirror()?.meta?.attachments ?? []).map((file) => file.name)
      ).toEqual(kind === "text" ? [] : ["new.png"])
    }
  )

  it("restores an ACKed recovery after remount with explicit file reattachment", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "after-reload",
      status: "delivered",
    })
    const view = renderComposer(localOnline)
    select(new File(["image"], "reattach.png"))
    fireEvent.input(input(), { target: { value: "recover after reload" } })
    flush()
    send()
    await waitFor(() => expect(input().value).toBe(""))
    view.unmount()
    renderComposer({
      ...localOnline,
      lastTurn: { turnId: "after-reload", status: "failed" },
    })
    expect(input().value).toBe("")
    fireEvent.click(screen.getByTestId("remote-control-restore-failed"))
    flush()
    expect(mirror()?.prompt).toBe("recover after reload")
    expect(mirror()?.meta?.attachments?.[0].name).toBe("reattach.png")
    expect(input().value).toBe("recover after reload")
    expect(screen.getByText("Reattach")).toBeTruthy()
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  })

  it("shows a failed host receipt before the admission response without automatically restoring", async () => {
    let finish!: (receipt: unknown) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    const [control, setControl] = createSignal<SessionControl>(localOnline)
    renderComposer(localOnline, session, undefined, () => true, control)
    fireEvent.input(input(), { target: { value: "failed before ACK" } })
    flush()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    setControl({
      ...localOnline,
      lastTurn: { turnId: "early-failure", status: "failed" },
    })
    flush()
    expect(screen.getByTestId("remote-control-failed")).toBeTruthy()
    finish({ turnId: "early-failure", status: "delivered" })
    await waitFor(() => expect(input().value).toBe(""))
    expect(screen.getByTestId("remote-control-restore-failed")).toBeTruthy()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("does not clear a current draft when the API changes during admission", async () => {
    let finish!: (receipt: unknown) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    renderComposer(localOnline)
    select(new File(["image"], "keep.png"))
    fireEvent.input(input(), { target: { value: "keep this draft" } })
    flush()
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    mocks.api = "https://other-api.example.test"
    finish({ turnId: "old-api", status: "delivered" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(input().value).toBe("keep this draft")
    expect(screen.getByText("keep.png")).toBeTruthy()
    expect(mirror()?.prompt).toBe("keep this draft")
    expect(mirror()?.meta?.attachments?.[0].name).toBe("keep.png")
    expect(mocks.touchSession).not.toHaveBeenCalled()
    expect(mocks.toast.warning).not.toHaveBeenCalled()
  })

  it("blocks an unchanged admitted draft after quota failure, including a finished receipt", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "admitted",
      status: "delivered",
    })
    const [control, setControl] = createSignal<SessionControl>(localOnline)
    renderComposer(localOnline, session, undefined, () => true, control)
    select(new File(["image"], "keep-quota.png"))
    fireEvent.input(input(), { target: { value: "already submitted" } })
    flush()
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    try {
      send()
      await waitFor(() =>
        expect(
          screen.getByTestId("remote-control-retained-admission")
        ).toBeTruthy()
      )
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(true)
      setControl({
        ...localOnline,
        lastTurn: { turnId: "admitted", status: "finished" },
      })
      flush()
      expect(input().value).toBe("already submitted")
      expect(screen.getByText("keep-quota.png")).toBeTruthy()
      fireEvent.keyDown(input(), { key: "Enter" })
      flush()
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      fireEvent.input(input(), {
        target: { value: "a new intentional message" },
      })
      flush()
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(false)
      expect(
        screen.queryByTestId("remote-control-retained-admission")
      ).toBeNull()
    } finally {
      blocked.mockRestore()
    }
  })

  it("allows explicit retry only for the retained admission's failed receipt and reuses its upload", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "admitted",
      status: "delivered",
    })
    const [control, setControl] = createSignal<SessionControl>(localOnline)
    renderComposer(localOnline, session, undefined, () => true, control)
    select(new File(["image"], "retry-quota.png"))
    fireEvent.input(input(), { target: { value: "retry only on failure" } })
    flush()
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    try {
      send()
      await waitFor(() =>
        expect(
          screen.getByTestId("remote-control-retained-admission")
        ).toBeTruthy()
      )
      setControl({
        ...localOnline,
        lastTurn: { turnId: "different", status: "failed" },
      })
      flush()
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(true)
      setControl({
        ...localOnline,
        lastTurn: { turnId: "admitted", status: "failed" },
      })
      flush()
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(false)
      mocks.submitSessionTurn.mockResolvedValue({
        turnId: "retry",
        status: "delivered",
      })
      send()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
      )
      await waitFor(() =>
        expect(
          screen.getByTestId("remote-control-retained-admission")
        ).toBeTruthy()
      )
      expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
      expect(mocks.submitSessionTurn.mock.calls[1][1].attachmentIds).toEqual([
        blobReceipt.contentId,
      ])
      setControl({
        ...localOnline,
        lastTurn: { turnId: "admitted", status: "failed" },
      })
      flush()
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(true)
      expect(input().value).toBe("retry only on failure")
    } finally {
      blocked.mockRestore()
    }
  })

  it("unlocks an explicit restored draft after a different retained admission and a cloud handoff without navigation", async () => {
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "quota-A",
      status: "delivered",
    })
    mocks.continueSessionInCloud.mockResolvedValue({ jobId: "cloud-job" })
    const [control, setControl] = createSignal<SessionControl>(localOnline)
    renderComposer(localOnline, session, undefined, () => true, control)
    fireEvent.input(input(), {
      target: { value: "A retained after backup failure" },
    })
    flush()
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    try {
      send()
      await waitFor(() =>
        expect(
          screen.getByTestId("remote-control-retained-admission")
        ).toBeTruthy()
      )
    } finally {
      blocked.mockRestore()
    }
    setControl({
      ...localOnline,
      host: { ...localOnline.host!, online: false },
      lastTurn: { turnId: "quota-A", status: "failed" },
    })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-continue-cloud"))
    flush()
    await waitFor(() => expect(input().value).toBe(""))
    expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
    writeLocalDraft(
      {
        uid: "test-user",
        accountVersion: 1,
        kgID: "",
        agentID: `remote-recovery:${JSON.stringify([mocks.api, "external:inference-abc", "abc", "other-tab-B"])}`,
        localOnly: true,
      },
      { prompt: "B explicitly restored", updatedAt: Date.now() }
    )
    setControl({
      ...localOnline,
      lastTurn: { turnId: "other-tab-B", status: "failed" },
    })
    flush()
    expect(screen.getByTestId("remote-control-retained-admission")).toBeTruthy()
    fireEvent.click(screen.getByTestId("remote-control-restore-failed"))
    flush()
    expect(input().value).toBe("B explicitly restored")
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(false)
    expect(screen.queryByTestId("remote-control-retained-admission")).toBeNull()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    send()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
    )
  })

  it("keeps the draft and files if an admitted message's recovery mirror cannot be saved", async () => {
    renderComposer(localOnline)
    select(new File(["image"], "quota.png"))
    fireEvent.input(input(), { target: { value: "keep on quota failure" } })
    flush()
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    try {
      send()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(input().value).toBe("keep on quota failure")
      expect(screen.getByText("quota.png")).toBeTruthy()
      expect(mirror()?.prompt).toBe("keep on quota failure")
      expect(mirror()?.meta?.attachments?.[0].name).toBe("quota.png")
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        "Message submitted. Your draft is kept because recovery could not be saved."
      )
    } finally {
      blocked.mockRestore()
    }
  })
})

it("reports an unsuccessful recovery restore without focusing or overwriting the draft", async () => {
  mocks.submitSessionTurn.mockResolvedValue({
    turnId: "restore-failed",
    status: "delivered",
  })
  const [control, setControl] = createSignal<SessionControl>(localOnline)
  renderComposer(localOnline, session, undefined, () => true, control)
  const picker = document.getElementById(
    "remote-control-file-input"
  ) as HTMLInputElement
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [new File(["image"], "restore-failed.png")],
  })
  fireEvent.change(picker)
  flush()
  fireEvent.input(input(), { target: { value: "Recover this original" } })
  flush()
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  await waitFor(() => expect(input().value).toBe(""))
  setControl({
    ...localOnline,
    lastTurn: { turnId: "restore-failed", status: "failed" },
  })
  flush()
  const restore = await screen.findByTestId("remote-control-restore-failed")
  mocks.rejectRestore = true
  const focus = vi.spyOn(input(), "focus")
  fireEvent.click(restore)
  flush()
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "Could not restore the message. Reattach the files and try again."
  )
  expect(focus).not.toHaveBeenCalled()
  expect(input().value).toBe("")
  expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  mocks.rejectRestore = false
  fireEvent.click(restore)
  flush()
  expect(input().value).toBe("Recover this original")
  expect(screen.getByText("restore-failed.png")).toBeTruthy()
  expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
})

it("fences staging invalidated by the API without feedback in its successor", async () => {
  let finish!: (receipt: EagerUpload) => void
  mocks.uploadFile.mockReturnValue(
    new Promise<EagerUpload>((resolve) => (finish = resolve))
  )
  renderComposer(localOnline)
  const picker = document.getElementById(
    "remote-control-file-input"
  ) as HTMLInputElement
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [new File(["image"], "old-api.png")],
  })
  fireEvent.change(picker)
  flush()
  fireEvent.input(input(), { target: { value: "Keep this snapshot" } })
  flush()
  fireEvent.click(screen.getByTestId("remote-control-send"))
  flush()
  await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1))
  mocks.api = "https://different-preview-api.heyditto.ai"
  finish(blobReceipt)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(mocks.toast.message).not.toHaveBeenCalled()
  expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  expect(input().value).toBe("Keep this snapshot")
  expect(screen.getByText("old-api.png")).toBeTruthy()
})

describe("capability-driven Claude delivery modes", () => {
  const tuiDelivery = {
    queue: true,
    steer: true,
    interrupt: true,
    nativeScheduling: false,
  }
  const owner = (
    promptDelivery = tuiDelivery
  ): Pick<RemoteSessionControl, "capabilities" | "permissionReason"> => ({
    capabilities: {
      canPrompt: true,
      canManageAccess: true,
      canInterrupt: true,
      canRunCommands: true,
      canAnswerPrompts: true,
      canContinueInCloud: true,
      promptDelivery,
    },
    permissionReason: "owner",
  })
  const running: SessionControl = {
    ...localOnline,
    lastTurn: { turnId: "active", status: "running" },
  }
  const choose = (file: File) => {
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: [file],
    })
    fireEvent.change(picker)
    flush()
  }
  beforeEach(() => {
    mocks.submitSessionTurn
      .mockReset()
      .mockResolvedValue({ turnId: "new-mode-turn", status: "delivered" })
    mocks.interruptSessionTurn.mockReset().mockResolvedValue(undefined)
    mocks.uploadFile.mockReset().mockResolvedValue(blobReceipt)
    mocks.getSessionCommands.mockResolvedValue({ mode: "tui", commands: [] })
    mocks.deliveryMode = "queue"
  })

  describe("with Send now saved as the default (DITTO-2443)", () => {
    beforeEach(() => {
      mocks.deliveryMode = "steer"
    })

    it("makes Send now the primary action and Enter, with Queue one Ctrl+Enter away", async () => {
      renderComposer(running, session, () => owner())
      fireEvent.input(input(), { target: { value: "steer by default" } })
      flush()
      const primary = screen.getByTestId("remote-control-send")
      expect(primary.textContent).toBe("Send now")
      expect(primary.dataset.deliveryMode).toBe("steer")
      expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
      expect(screen.getByTestId("remote-control-send-normal").textContent).toBe(
        "Queue"
      )
      fireEvent.keyDown(input(), { key: "Enter" })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        kind: "prompt",
        deliveryMode: "steer",
        text: "steer by default",
      })
    })

    it("keeps the normal Queue on Ctrl+Enter and the secondary button", async () => {
      renderComposer(running, session, () => owner())
      fireEvent.input(input(), { target: { value: "queue this one" } })
      flush()
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        deliveryMode: "queue",
        text: "queue this one",
      })
    })

    it("sends via the secondary normal button", async () => {
      renderComposer(running, session, () => owner())
      fireEvent.input(input(), { target: { value: "click queue" } })
      flush()
      fireEvent.click(screen.getByTestId("remote-control-send-normal"))
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        deliveryMode: "queue",
      })
    })

    it("sends now on Ctrl+Enter where the session steers but cannot queue", async () => {
      renderComposer(running, session, () =>
        owner({ ...tuiDelivery, queue: false })
      )
      fireEvent.input(input(), { target: { value: "no queue here" } })
      flush()
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        deliveryMode: "steer",
        text: "no queue here",
      })
    })

    it("explains instead of silently dropping a mid-turn command on Ctrl+Enter", async () => {
      mocks.getSessionCommands.mockResolvedValue({
        mode: "tui",
        commands: [
          {
            name: "compact",
            description: "Compact the conversation",
            source: "builtin",
            headless: true,
          },
        ],
      })
      renderComposer(running, session, () => owner())
      // The catalog must be loaded before a slash line is a command.
      fireEvent.input(input(), { target: { value: "/" } })
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-palette")).toBeTruthy()
      )
      fireEvent.input(input(), { target: { value: "/compact keep notes" } })
      flush()
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
      flush()
      await waitFor(() =>
        expect(mocks.toast.message).toHaveBeenCalledWith(
          "Commands can't be sent while a turn is running."
        )
      )
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      expect(input().value).toBe("/compact keep notes")
    })

    it("falls back to the normal send where the session cannot steer", async () => {
      renderComposer(running, session, () =>
        owner({ ...tuiDelivery, steer: false })
      )
      fireEvent.input(input(), { target: { value: "no steering here" } })
      flush()
      const primary = screen.getByTestId("remote-control-send")
      expect(primary.textContent).toBe("Queue")
      expect(primary.dataset.deliveryMode).toBe("queue")
      expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
      expect(screen.queryByTestId("remote-control-send-normal")).toBeNull()
      fireEvent.keyDown(input(), { key: "Enter" })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        deliveryMode: "queue",
      })
    })
  })

  it("explains terminal dialog handling only for offered steering without remounting input", () => {
    const [access, setAccess] = createSignal(owner())
    renderComposer(running, session, access)
    const field = input()
    choose(new File(["image"], "caption-draft.png"))
    fireEvent.input(field, { target: { value: "Keep this unsent intent" } })
    flush()
    field.focus()
    field.setSelectionRange(7, 7)
    const note = screen.getByTestId("remote-control-steer-dialog-note")
    expect(note.textContent).toBe(
      "After Send now, handle permission prompts and questions in the device’s terminal. Stop stays available."
    )
    expect(
      screen
        .getByTestId("remote-control-send-now")
        .getAttribute("aria-describedby")
    ).toBe(note.id)
    expect(
      (screen.getByTestId("remote-control-interrupt") as HTMLButtonElement)
        .disabled
    ).toBe(false)
    setAccess(owner({ ...tuiDelivery, steer: false }))
    flush()
    expect(screen.queryByTestId("remote-control-steer-dialog-note")).toBeNull()
    expect(input()).toBe(field)
    expect(document.activeElement).toBe(field)
    expect(field.selectionStart).toBe(7)
    expect(field.value).toBe("Keep this unsent intent")
    expect(screen.getByText("caption-draft.png")).toBeTruthy()
    expect(
      readLocalDraft({
        uid: "test-user",
        accountVersion: 1,
        agentID: "remote-control:external:inference-abc",
        kgID: "",
        localOnly: true,
      })?.prompt
    ).toBe("Keep this unsent intent")
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  })

  it.each(["channels", "grantee", "legacy", "no-steer"])(
    "omits the post-steer dialog caption for %s",
    (kind) => {
      let state: SessionControl = running
      let access = owner()
      if (kind === "channels") {
        state = { ...running, mode: "headless" }
        access = owner({
          queue: false,
          steer: false,
          interrupt: false,
          nativeScheduling: true,
        })
      } else if (kind === "grantee") {
        access = {
          capabilities: { ...noRemoteSessionCapabilities, canPrompt: true },
          permissionReason: "granted",
        }
      } else if (kind === "legacy") {
        const capabilities = { ...access.capabilities }
        delete capabilities.promptDelivery
        access = { ...access, capabilities }
      } else access = owner({ ...tuiDelivery, steer: false })
      renderComposer(state, session, () => access)
      expect(
        screen.queryByTestId("remote-control-steer-dialog-note")
      ).toBeNull()
      expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
    }
  )

  it.each(["queue", "steer"] as const)(
    "uses %s while working and keeps Stop independent",
    async (mode) => {
      renderComposer(running, session, () => owner())
      fireEvent.input(input(), { target: { value: "new direction" } })
      flush()
      expect(screen.getByTestId("remote-control-send").textContent).toBe(
        "Queue"
      )
      expect(
        screen.getByTestId("remote-control-interrupt").textContent
      ).toContain("Stop")
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: mode === "steer" })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
        kind: "prompt",
        deliveryMode: mode,
        text: "new direction",
      })
      expect(mocks.interruptSessionTurn).not.toHaveBeenCalled()
    }
  )

  it("keeps Stop usable during attachment staging and a held Queue POST", async () => {
    let upload!: (value: EagerUpload) => void
    let admitted!: (value: unknown) => void
    mocks.uploadFile.mockReturnValue(
      new Promise<EagerUpload>((resolve) => {
        upload = resolve
      })
    )
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((resolve) => {
        admitted = resolve
      })
    )
    renderComposer(running, session, () => owner())
    choose(new File(["image"], "during-work.png"))
    fireEvent.input(input(), { target: { value: "queue this image" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1))
    const stop = screen.getByTestId(
      "remote-control-interrupt"
    ) as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    fireEvent.click(stop)
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    await waitFor(() => expect(stop.disabled).toBe(false))
    expect(input().value).toBe("queue this image")
    upload(blobReceipt)
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(
      (screen.getByTestId("remote-control-interrupt") as HTMLButtonElement)
        .disabled
    ).toBe(false)
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(2)
    )
    expect(input().value).toBe("queue this image")
    expect(screen.getByText("during-work.png")).toBeTruthy()
    admitted({ turnId: "queued-image", status: "queued" })
    await waitFor(() => expect(input().value).toBe(""))
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  })

  it("uses native scheduling for Channels without offering Queue, Send now or Stop", async () => {
    const access = owner({
      queue: false,
      steer: false,
      interrupt: false,
      nativeScheduling: true,
    })
    access.capabilities.canInterrupt = false
    renderComposer(running, session, () => access)
    fireEvent.input(input(), { target: { value: "native scheduled input" } })
    flush()
    expect(screen.getByTestId("remote-control-send").textContent).toBe(
      "Send to Claude"
    )
    expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
    expect(screen.queryByTestId("remote-control-interrupt")).toBeNull()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    fireEvent.keyDown(input(), { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(
      mocks.submitSessionTurn.mock.calls[0][1].deliveryMode
    ).toBeUndefined()
  })

  it("keeps grantees on trusted text without steering, Stop or attachments", async () => {
    const access = {
      capabilities: {
        ...noRemoteSessionCapabilities,
        canPrompt: true,
        promptDelivery: tuiDelivery,
      },
      permissionReason: "granted" as const,
    }
    renderComposer(running, session, () => access)
    fireEvent.input(input(), { target: { value: "trusted text" } })
    flush()
    expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
    expect(screen.queryByTestId("remote-control-interrupt")).toBeNull()
    expect(
      (screen.getByLabelText("Attach files") as HTMLButtonElement).disabled
    ).toBe(true)
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    fireEvent.keyDown(input(), { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1].deliveryMode).toBe("queue")
  })

  it("does not use new modes for an unknown receipt or a non-Claude harness", () => {
    const [control, setControl] = createSignal<SessionControl>({
      ...running,
      lastTurn: { turnId: "future", status: "unknown" },
    })
    renderComposer(
      running,
      session,
      () => owner(),
      () => true,
      control
    )
    fireEvent.input(input(), { target: { value: "keep this draft" } })
    flush()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    fireEvent.keyDown(input(), { key: "Enter" })
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    const field = input()
    setControl({ ...running, harness: "codex" })
    flush()
    expect(screen.queryByTestId("remote-control-send-now")).toBeNull()
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    expect(field.value).toBe("keep this draft")
  })

  it("rechecks steering capability after upload and reuses the Ready image for a normal Queue", async () => {
    let upload!: (value: EagerUpload) => void
    mocks.uploadFile.mockReturnValue(
      new Promise<EagerUpload>((resolve) => {
        upload = resolve
      })
    )
    const [access, setAccess] = createSignal(owner())
    renderComposer(running, session, access)
    choose(new File(["image"], "capability-change.png"))
    fireEvent.input(input(), { target: { value: "keep my intent" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1))
    setAccess(owner({ ...tuiDelivery, steer: false }))
    flush()
    upload(blobReceipt)
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    )
    await waitFor(() =>
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    // Ready and uploading=false publish before the caller resumes stage().
    // Drain its continuation before asserting it never submitted revoked input.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("keep my intent")
    expect(mocks.toast.message).toHaveBeenCalledWith(
      "This session can no longer accept that delivery mode. Your draft is kept."
    )
    expect(mocks.toast.message).not.toHaveBeenCalledWith(
      "You no longer have access to send to this session. Your draft is kept."
    )
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1].deliveryMode).toBe("queue")
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  })

  it.each(["permission", "api", "scope"])(
    "keeps Ready input on %s loss during staging without stale feedback",
    async (loss) => {
      let upload!: (value: EagerUpload) => void
      mocks.uploadFile.mockReturnValue(
        new Promise<EagerUpload>((resolve) => {
          upload = resolve
        })
      )
      const [access, setAccess] = createSignal(owner())
      const [active, setActive] = createSignal(true)
      renderComposer(running, session, access, active)
      choose(new File(["image"], "permission-change.png"))
      const draft = "  retain exact intent\n"
      fireEvent.input(input(), { target: { value: draft } })
      flush()
      fireEvent.click(screen.getByTestId("remote-control-send-now"))
      flush()
      await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1))
      // The real upload finishes; interleave the change before send resumes
      // its awaited stage(), after Ready and its content ID are retained.
      mocks.afterStage = () => {
        if (loss === "permission")
          setAccess({
            capabilities: noRemoteSessionCapabilities,
            permissionReason: "not_shared",
          })
        else if (loss === "api")
          mocks.api = "https://other-preview-api.heyditto.ai"
        else setActive(false)
        flush()
      }
      upload(blobReceipt)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      if (loss === "permission") {
        expect(input().value).toBe(draft)
        expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
        expect(mocks.toast.message).toHaveBeenCalledWith(
          "You no longer have access to send to this session. Your draft is kept."
        )
        expect(mocks.toast.message).not.toHaveBeenCalledWith(
          "This session can no longer accept that delivery mode. Your draft is kept."
        )
      } else expect(mocks.toast.message).not.toHaveBeenCalled()
      expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
    }
  )

  it("preserves actual leading indentation and trailing whitespace in the submitted prompt", async () => {
    renderComposer(localOnline, session, () => owner())
    const body = "  indented context\n\tsecond line 🖼️  \n"
    fireEvent.input(input(), { target: { value: body } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1].text).toBe(body)
  })

  it("keeps IME, newlines and known command completion separate from Send now", async () => {
    mocks.getSessionCommands.mockResolvedValue({
      mode: "tui",
      commands: [
        {
          name: "compact",
          description: "Compact",
          source: "builtin",
          headless: true,
        },
      ],
    })
    renderComposer(localOnline, session, () => owner())
    fireEvent.input(input(), { target: { value: "/compact" } })
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-palette")).toBeTruthy()
    )
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true })
    flush()
    expect(input().value).toBe("/compact")
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(input().value).toBe("/compact ")
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    fireEvent.keyDown(input(), { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
      kind: "command",
      command: { name: "compact" },
    })
    expect(
      mocks.submitSessionTurn.mock.calls[0][1].deliveryMode
    ).toBeUndefined()
    fireEvent.input(input(), { target: { value: "line one" } })
    flush()
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true })
    flush()
    fireEvent.keyDown(input(), {
      key: "Enter",
      ctrlKey: true,
      isComposing: true,
    })
    flush()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("preserves the draft and Ready image on unconfirmed ACK without retrying or dropping capability", async () => {
    mocks.submitSessionTurn.mockRejectedValue({
      status: 409,
      code: "session_delivery_unconfirmed",
      message: "PRIVATE_DELIVERY_URL",
    })
    renderComposer(running, session, () => owner())
    choose(new File(["image"], "uncertain.png"))
    fireEvent.input(input(), { target: { value: "check native first" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(input().value).toBe("check native first")
    expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    expect(screen.getByTestId("remote-control-send-now")).toBeTruthy()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain("PRIVATE_DELIVERY_URL")
    expect(JSON.stringify(mocks.fileErrorNotification.mock.calls)).toContain(
      "Check the terminal"
    )
    expect(screen.queryByTestId("remote-control-host-offline")).toBeNull()
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    )
    expect(
      (screen.getByTestId("remote-control-send-now") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId("remote-control-allow-retry"))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    )
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(input().value).toBe("check native first")
    expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "explicit-retry",
      status: "delivered",
    })
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
    )
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    "keeps idle CtrlEnter as normal Send when steer is unavailable (Channels=%s)",
    async (channels) => {
      const caps = channels
        ? {
            queue: false,
            steer: false,
            interrupt: false,
            nativeScheduling: true,
          }
        : { ...tuiDelivery, steer: false }
      renderComposer(localOnline, session, () => owner(caps))
      fireEvent.input(input(), { target: { value: "normal idle send" } })
      flush()
      fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
      flush()
      await waitFor(() =>
        expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn.mock.calls[0][1].deliveryMode).toBe(
        channels ? undefined : "queue"
      )
    }
  )

  it("reports unsupported CtrlEnter during work and never downgrades to Queue", async () => {
    renderComposer(running, session, () =>
      owner({ ...tuiDelivery, steer: false })
    )
    fireEvent.input(input(), { target: { value: "keep my steering intent" } })
    flush()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(mocks.toast.message).toHaveBeenCalledWith(
      "Send now isn't supported for this session. Use its normal Send action."
    )
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(input().value).toBe("keep my steering intent")
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it("refuses Send now visibly if its durable marker cannot be saved, preserving Ready input and Stop", async () => {
    mocks.interruptSessionTurn.mockResolvedValue({ status: "interrupting" })
    renderComposer(running, session, () => owner())
    choose(new File(["image"], "capacity-steer.png"))
    fireEvent.input(input(), { target: { value: "keep this image and text" } })
    flush()
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError")
    })
    try {
      fireEvent.click(screen.getByTestId("remote-control-send-now"))
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("remote-control-prepare-failed")).toBeTruthy()
      )
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      expect(input().value).toBe("keep this image and text")
      expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
      fireEvent.click(screen.getByTestId("remote-control-interrupt"))
      flush()
      await waitFor(() =>
        expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
      )
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    } finally {
      blocked.mockRestore()
    }
  })

  it("retains the uncertainty fence across remount, including when no active receipt is visible, with independent Stop", async () => {
    mocks.submitSessionTurn.mockRejectedValue({
      status: 409,
      code: "session_delivery_unconfirmed",
    })
    mocks.interruptSessionTurn.mockResolvedValue({ status: "interrupting" })
    const first = renderComposer(localOnline, session, () => owner())
    fireEvent.input(input(), { target: { value: "same uncertain text" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    first.unmount()
    renderComposer(localOnline, session, () => owner())
    expect(input().value).toBe("same uncertain text")
    expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId("remote-control-allow-retry"))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    )
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(input().value).toBe("same uncertain text")
  })

  it("keeps a newer draft when an old steer becomes uncertain and blocks returning to the original payload", async () => {
    let fail!: (reason: unknown) => void
    mocks.submitSessionTurn.mockReturnValue(
      new Promise((_resolve, reject) => (fail = reject))
    )
    renderComposer(running, session, () => owner())
    fireEvent.input(input(), { target: { value: "original intent" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    fireEvent.input(input(), { target: { value: "newer intent" } })
    flush()
    fail({ status: 409, code: "session_delivery_unconfirmed" })
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(input().value).toBe("newer intent")
    expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    fireEvent.input(input(), { target: { value: "original intent" } })
    flush()
    expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("retires only a definitely refused steer so ordinary admission errors remain retryable", async () => {
    mocks.submitSessionTurn.mockRejectedValue(
      new DittoHTTPError(400, "Request refused", {
        payload: { status: 400, code: "session_control_text_invalid" },
      })
    )
    renderComposer(localOnline, session, () => owner())
    fireEvent.input(input(), { target: { value: "definite refusal" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
    )
  })

  it.each(["queue", "steer"] as const)(
    "uses uncertainty copy for the attempted operation (%s)",
    async (mode) => {
      mocks.submitSessionTurn.mockRejectedValue({
        status: 409,
        code: "session_delivery_unconfirmed",
      })
      renderComposer(running, session, () => owner())
      fireEvent.input(input(), { target: { value: "keep input" } })
      flush()
      fireEvent.click(
        screen.getByTestId(
          mode === "steer" ? "remote-control-send-now" : "remote-control-send"
        )
      )
      flush()
      await waitFor(() =>
        expect(mocks.fileErrorNotification).toHaveBeenCalled()
      )
      const calls = JSON.stringify(mocks.fileErrorNotification.mock.calls)
      expect(calls).toContain(
        mode === "steer" ? "Send now was not confirmed" : "Could not send turn"
      )
      if (mode === "queue") expect(calls).not.toContain("Send now")
      expect(input().value).toBe("keep input")
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    }
  )

  it.each(["scope", "api"])(
    "retires a ready but never-submitted attempt after its %s changes",
    async (changed) => {
      const [active, setActive] = createSignal(true)
      let prepared = 0
      const submissionKeys = () =>
        Array.from({ length: localStorage.length }, (_, index) =>
          localStorage.key(index)
        ).filter((key) => key?.includes("remote-submission:"))
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: {
          request: (
            _name: string,
            _options: unknown,
            run: () => { kind?: string }
          ) => {
            const result = run()
            if (result?.kind === "ready") {
              expect(submissionKeys()).toHaveLength(1)
              if (changed === "scope") setActive(false)
              else mocks.api = "https://other-api.heyditto.ai"
              prepared++
            }
            return Promise.resolve(result)
          },
        },
      })
      renderComposer(running, session, () => owner(), active)
      fireEvent.input(input(), { target: { value: "never left preparation" } })
      flush()
      fireEvent.click(screen.getByTestId("remote-control-send-now"))
      flush()
      await waitFor(() => expect(prepared).toBe(1))
      await waitFor(() => expect(submissionKeys()).toEqual([]))
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      expect(input().value).toBe("never left preparation")
    }
  )

  it("keeps Stop independent while preparation is held and rejects a newer draft before POST", async () => {
    let resume!: () => void
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, run: () => unknown) =>
          new Promise((resolve) => {
            resume = () => resolve(run())
          }),
      },
    })
    mocks.interruptSessionTurn.mockResolvedValue({ status: "interrupting" })
    renderComposer(running, session, () => owner())
    fireEvent.input(input(), { target: { value: "old steer" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(resume).toBeTypeOf("function"))
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(
      (screen.getByTestId("remote-control-interrupt") as HTMLButtonElement)
        .disabled
    ).toBe(false)
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    fireEvent.input(input(), { target: { value: "newer input" } })
    flush()
    resume()
    await waitFor(() =>
      expect(
        (screen.getByTestId("remote-control-send-now") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("newer input")
    expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
  })

  it("retires a prepared steer when Stop starts during preparation without losing ready input", async () => {
    let resumePreparation!: () => void
    let finishStop!: () => void
    let preparations = 0
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, run: () => unknown) => {
          if (preparations++ === 0)
            return new Promise((resolve) => {
              resumePreparation = () => resolve(run())
            })
          return Promise.resolve(run())
        },
      },
    })
    mocks.interruptSessionTurn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStop = () => resolve(undefined)
        })
    )
    renderComposer(running, session, () => owner())
    choose(new File(["image"], "ready-steer.png", { type: "image/png" }))
    fireEvent.input(input(), { target: { value: "retain this steer" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(resumePreparation).toBeTypeOf("function"))
    expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    const stop = screen.getByTestId(
      "remote-control-interrupt"
    ) as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    fireEvent.click(stop)
    flush()
    await waitFor(() => expect(finishStop).toBeTypeOf("function"))
    resumePreparation()
    // Drain the preparation continuation while the real independent Stop write
    // is still held. A guard only before the Web Lock cannot prevent this race.
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(input().value).toBe("retain this steer")
    expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    const intentKeys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)
    ).filter((key) => key?.includes("remote-submission:"))
    expect(intentKeys).toEqual([])
    expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    finishStop()
    await waitFor(() => expect(stop.disabled).toBe(false))
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    )
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(mocks.submitSessionTurn.mock.calls[0][1]).toMatchObject({
      text: "retain this steer",
      deliveryMode: "steer",
      attachmentIds: [blobReceipt.contentId],
    })
  })

  it("does not clear an uncertainty record after input changes during held acknowledgement", async () => {
    mocks.submitSessionTurn.mockRejectedValue({
      status: 409,
      code: "session_delivery_unconfirmed",
    })
    mocks.interruptSessionTurn.mockResolvedValue({ status: "interrupting" })
    renderComposer(running, session, () => owner())
    fireEvent.input(input(), { target: { value: "uncertain original" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    let resume!: () => void
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, run: () => unknown) =>
          new Promise((resolve) => {
            resume = () => resolve(run())
          }),
      },
    })
    fireEvent.click(screen.getByTestId("remote-control-allow-retry"))
    flush()
    await waitFor(() => expect(resume).toBeTypeOf("function"))
    fireEvent.input(input(), { target: { value: "new draft wins" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    resume()
    await waitFor(() =>
      expect(
        (screen.getByTestId("remote-control-send") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    expect(input().value).toBe("new draft wins")
    fireEvent.input(input(), { target: { value: "uncertain original" } })
    flush()
    expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("rechecks a persisted fence after reattachment staging without posting or uploading again on explicit retry", async () => {
    mocks.submitSessionTurn.mockRejectedValue({
      status: 409,
      code: "session_delivery_unconfirmed",
    })
    const original = renderComposer(running, session, () => owner())
    choose(new File(["image"], "same-image.png"))
    fireEvent.input(input(), { target: { value: "uncertain image" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    original.unmount()
    renderComposer(running, session, () => owner())
    choose(new File(["image"], "same-image.png"))
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    expect(input().value).toBe("uncertain image")
    expect(screen.getByRole("status", { name: "Ready" })).toBeTruthy()
    fireEvent.click(screen.getByTestId("remote-control-allow-retry"))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("remote-control-unconfirmed")).toBeNull()
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    mocks.submitSessionTurn.mockResolvedValue({
      turnId: "manual-queue",
      status: "queued",
    })
    fireEvent.click(screen.getByTestId("remote-control-send"))
    flush()
    await waitFor(() =>
      expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(2)
    )
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2)
    expect(mocks.submitSessionTurn.mock.calls[1][1].deliveryMode).toBe("queue")
  })

  it("keeps send blocked and Stop independent if saved confirmations become unreadable", async () => {
    mocks.submitSessionTurn.mockRejectedValue({
      status: 409,
      code: "session_delivery_unconfirmed",
    })
    mocks.interruptSessionTurn.mockResolvedValue({ status: "interrupting" })
    renderComposer(localOnline, session, () => owner())
    fireEvent.input(input(), { target: { value: "keep unresolved" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    const deny = vi.spyOn(localStorage, "key").mockImplementation(() => {
      throw new DOMException("SecurityError")
    })
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "ditto:composer-draft:v1:remote-submission:",
      })
    )
    flush()
    expect(
      screen.getByTestId("remote-control-confirmations-unavailable")
    ).toBeTruthy()
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    fireEvent.click(screen.getByTestId("remote-control-check-storage"))
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId("remote-control-interrupt"))
    flush()
    await waitFor(() =>
      expect(mocks.interruptSessionTurn).toHaveBeenCalledTimes(1)
    )
    deny.mockRestore()
    fireEvent.click(screen.getByTestId("remote-control-check-storage"))
    flush()
    expect(
      screen.queryByTestId("remote-control-confirmations-unavailable")
    ).toBeNull()
    expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    expect(input().value).toBe("keep unresolved")
    expect(mocks.submitSessionTurn).toHaveBeenCalledTimes(1)
  })

  it("keeps unknown receipt feedback truthful on CtrlEnter without treating the capability as unsupported", () => {
    renderComposer(
      { ...running, lastTurn: { turnId: "unknown-turn", status: "unknown" } },
      session,
      () => owner()
    )
    fireEvent.input(input(), {
      target: { value: "wait for the actual receipt" },
    })
    flush()
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    expect(mocks.toast.message).not.toHaveBeenCalled()
    expect(input().value).toBe("wait for the actual receipt")
    expect(
      screen.getByText("Waiting for the host to confirm this message's status.")
    ).toBeTruthy()
  })

  it("treats a lost network response as uncertain instead of a definite refusal", async () => {
    mocks.submitSessionTurn.mockRejectedValue(new TypeError("connection lost"))
    renderComposer(running, session, () => owner())
    fireEvent.input(input(), { target: { value: "check before retrying" } })
    flush()
    fireEvent.click(screen.getByTestId("remote-control-send-now"))
    flush()
    await waitFor(() => expect(mocks.fileErrorNotification).toHaveBeenCalled())
    expect(screen.getByTestId("remote-control-unconfirmed")).toBeTruthy()
    expect(JSON.stringify(mocks.fileErrorNotification.mock.calls)).toContain(
      "was not confirmed"
    )
    expect(
      (screen.getByTestId("remote-control-send") as HTMLButtonElement).disabled
    ).toBe(true)
    expect(input().value).toBe("check before retrying")
  })

  it.each([false, true])(
    "completes CtrlEnter palette queries without sending partial text (active=%s)",
    async (active) => {
      mocks.getSessionCommands.mockResolvedValue({
        mode: "tui",
        commands: [
          {
            name: "review-pr",
            description: "Review",
            source: "builtin",
            headless: true,
          },
        ],
      })
      renderComposer(active ? running : localOnline, session, () => owner())
      fireEvent.input(input(), { target: { value: "/revie" } })
      flush()
      await screen.findByRole("option")
      const field = input()
      fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
      flush()
      expect(input()).toBe(field)
      expect(input().value).toBe("/review-pr ")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
    }
  )

  it.each(["/revie", "/review-pr"])(
    "explains a highlighted TUI-only command in headless mode without sending %s",
    async (query) => {
      mocks.getSessionCommands.mockResolvedValue({
        mode: "headless",
        commands: [
          {
            name: "review-pr",
            description: "Review",
            source: "builtin",
            headless: false,
          },
        ],
      })
      renderComposer({ ...localOnline, mode: "headless" }, session, () =>
        owner()
      )
      fireEvent.input(input(), { target: { value: query } })
      flush()
      await screen.findByRole("option")
      const field = input()
      fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
      flush()
      expect(input()).toBe(field)
      expect(input().value).toBe(query)
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Needs the TUI; this session is headless"
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      expect(mocks.interruptSessionTurn).not.toHaveBeenCalled()
    }
  )

  it.each([
    ["Enter", "/revie"],
    ["Enter", "/review-pr"],
    ["Tab", "/revie"],
    ["Tab", "/review-pr"],
  ])(
    "explains inherited %s completion of unavailable headless %s without sending",
    async (key, query) => {
      mocks.getSessionCommands.mockResolvedValue({
        mode: "headless",
        commands: [
          {
            name: "review-pr",
            description: "Review",
            source: "builtin",
            headless: false,
          },
        ],
      })
      renderComposer({ ...localOnline, mode: "headless" }, session, () =>
        owner()
      )
      fireEvent.input(input(), { target: { value: query } })
      flush()
      await screen.findByRole("option")
      const field = input()
      fireEvent.keyDown(field, { key })
      flush()
      expect(input()).toBe(field)
      expect(input().value).toBe(query)
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Needs the TUI; this session is headless"
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
      expect(mocks.interruptSessionTurn).not.toHaveBeenCalled()
    }
  )

  it("keeps active unsupported CtrlEnter explicit even while the palette is open", async () => {
    mocks.getSessionCommands.mockResolvedValue({
      mode: "tui",
      commands: [
        {
          name: "review-pr",
          description: "Review",
          source: "builtin",
          headless: true,
        },
      ],
    })
    renderComposer(running, session, () =>
      owner({ ...tuiDelivery, steer: false })
    )
    fireEvent.input(input(), { target: { value: "/revie" } })
    flush()
    await screen.findByRole("option")
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true })
    flush()
    expect(input().value).toBe("/revie")
    expect(mocks.toast.message).toHaveBeenCalledWith(
      "Send now isn't supported for this session. Use its normal Send action."
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  })
})

it("warns when protected-only quota prevents saving the current draft, without deleting backups or losing input", async () => {
  const backup = {
    uid: "test-user",
    accountVersion: 1,
    agentID:
      'remote-recovery:["https://pr-test-api.heyditto.ai","external:inference-abc","abc","unresolved"]',
    kgID: "",
    localOnly: true,
  }
  writeLocalDraft(
    backup,
    { prompt: "Only uncertain backup", updatedAt: 1 },
    { evictOnQuota: false }
  )
  const original = readLocalDraft(backup)
  renderComposer(localOnline)
  const field = input()
  const reject = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("QuotaExceededError")
  })
  try {
    fireEvent.input(field, { target: { value: "Latest unsaved text" } })
    flush()
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: [new File(["image"], "keep-local.png")],
    })
    fireEvent.change(picker)
    flush()
    expect(
      screen.getByTestId("remote-control-draft-unsaved").textContent
    ).toContain("aren't saved")
    expect(
      screen.getByTestId("remote-control-draft-unsaved").textContent
    ).toContain("before reloading")
    expect(input()).toBe(field)
    expect(input().value).toBe("Latest unsaved text")
    expect(screen.getByText("keep-local.png")).toBeTruthy()
    expect(readLocalDraft(backup)).toEqual(original)
    expect(
      readLocalDraft({
        uid: "test-user",
        accountVersion: 1,
        agentID: "remote-control:external:inference-abc",
        kgID: "",
        localOnly: true,
      })
    ).toBeNull()
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  } finally {
    reject.mockRestore()
  }
  fireEvent.input(field, { target: { value: "Latest saved text" } })
  flush()
  await waitFor(() =>
    expect(screen.queryByTestId("remote-control-draft-unsaved")).toBeNull()
  )
  expect(input()).toBe(field)
  expect(input().value).toBe("Latest saved text")
  expect(readLocalDraft(backup)).toEqual(original)
  expect(
    readLocalDraft({
      uid: "test-user",
      accountVersion: 1,
      agentID: "remote-control:external:inference-abc",
      kgID: "",
      localOnly: true,
    })?.prompt
  ).toBe("Latest saved text")
  expect(screen.getByText("keep-local.png")).toBeTruthy()
})

describe("prompt actions through real Solid Query reconciliation", () => {
  const nativePrompt = (
    promptId: string,
    text: string,
    question = false
  ): SessionControl => ({
    ...localOnline,
    pendingPrompt: {
      promptId,
      kind: question ? "question" : "permission",
      text,
      options: question
        ? []
        : [
            { id: "1", label: "Yes once" },
            { id: "cancel", label: "Cancel" },
          ],
    },
  })
  const replacePrompt = (client: QueryClient, control: SessionControl) =>
    client.setQueryData(["composer-test-control"], { generation: 1, control })

  it("retires a pressed permission action on a fresh parsed prompt without remounting the composer", async () => {
    const h = renderComposer(
      nativePrompt("pressed-first", "Allow first?"),
      session,
      undefined,
      undefined,
      undefined,
      true
    )
    const field = input()
    fireEvent.input(field, { target: { value: "Preserve this main draft" } })
    flush()
    const picker = document.getElementById(
      "remote-control-file-input"
    ) as HTMLInputElement
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: [new File(["image"], "prompt-draft.png")],
    })
    fireEvent.change(picker)
    flush()
    field.focus()
    field.setSelectionRange(8, 8)
    const pressed = await screen.findByTestId("remote-control-prompt-option-1")
    fireEvent.pointerDown(pressed)
    replacePrompt(
      h.client,
      nativePrompt("successor-second", "Allow successor?")
    )
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-prompt").textContent).toContain(
        "Allow successor?"
      )
    )
    expect(pressed.isConnected).toBe(false)
    fireEvent.pointerUp(pressed)
    fireEvent.click(pressed)
    flush()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.answerSessionPrompt).not.toHaveBeenCalled()
    expect(input()).toBe(field)
    expect(field.value).toBe("Preserve this main draft")
    expect(document.activeElement).toBe(field)
    expect(field.selectionStart).toBe(8)
    expect(screen.getByText("prompt-draft.png")).toBeTruthy()
    fireEvent.click(screen.getByTestId("remote-control-prompt-option-1"))
    flush()
    await waitFor(() =>
      expect(mocks.answerSessionPrompt).toHaveBeenCalledWith(
        "external:inference-abc",
        "successor-second",
        "1"
      )
    )
    expect(mocks.answerSessionPrompt).toHaveBeenCalledTimes(1)
    expect(mocks.submitSessionTurn).not.toHaveBeenCalled()
  })

  it("binds a freeform answer to its prompt and rejects the detached old form", async () => {
    const h = renderComposer(
      nativePrompt("question-first", "First question?", true),
      session,
      undefined,
      undefined,
      undefined,
      true
    )
    const field = input()
    fireEvent.input(field, { target: { value: "Keep main question draft" } })
    flush()
    const first = (await screen.findByTestId(
      "remote-control-prompt-input"
    )) as HTMLInputElement
    fireEvent.input(first, {
      target: { value: "First answer must stay private to first" },
    })
    flush()
    const oldForm = first.closest("form")!
    replacePrompt(
      h.client,
      nativePrompt("question-second", "Second question?", true)
    )
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-prompt").textContent).toContain(
        "Second question?"
      )
    )
    const second = screen.getByTestId(
      "remote-control-prompt-input"
    ) as HTMLInputElement
    expect(second).not.toBe(first)
    expect(second.value).toBe("")
    expect(first.isConnected).toBe(false)
    fireEvent.submit(oldForm)
    flush()
    expect(mocks.answerSessionPrompt).not.toHaveBeenCalled()
    fireEvent.input(second, { target: { value: "Second answer" } })
    flush()
    fireEvent.submit(second.closest("form")!)
    flush()
    await waitFor(() =>
      expect(mocks.answerSessionPrompt).toHaveBeenCalledWith(
        "external:inference-abc",
        "question-second",
        "Second answer"
      )
    )
    expect(input()).toBe(field)
    expect(field.value).toBe("Keep main question draft")
  })

  it("does not clear a successor's answer when an older response settles", async () => {
    let finish!: () => void
    mocks.answerSessionPrompt.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    const h = renderComposer(
      nativePrompt("answer-in-flight", "Original question?", true),
      session,
      undefined,
      undefined,
      undefined,
      true
    )
    const first = (await screen.findByTestId(
      "remote-control-prompt-input"
    )) as HTMLInputElement
    fireEvent.input(first, { target: { value: "Original answer" } })
    flush()
    fireEvent.submit(first.closest("form")!)
    flush()
    await waitFor(() =>
      expect(mocks.answerSessionPrompt).toHaveBeenCalledTimes(1)
    )
    replacePrompt(
      h.client,
      nativePrompt("new-answer-draft", "Replacement question?", true)
    )
    await waitFor(() =>
      expect(screen.getByTestId("remote-control-prompt").textContent).toContain(
        "Replacement question?"
      )
    )
    const second = screen.getByTestId(
      "remote-control-prompt-input"
    ) as HTMLInputElement
    fireEvent.input(second, { target: { value: "Newer unsent answer" } })
    flush()
    finish()
    await waitFor(() =>
      expect(
        (
          screen.getByTestId(
            "remote-control-prompt-answer"
          ) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    )
    // A controller flight may clear before the outer respond() continuation.
    // Drain that continuation too, so an older answer cannot clear this draft.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(second.value).toBe("Newer unsent answer")
    expect(mocks.answerSessionPrompt).toHaveBeenCalledTimes(1)
  })
})
