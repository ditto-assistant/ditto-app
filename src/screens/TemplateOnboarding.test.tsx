/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TemplateOnboarding from "./TemplateOnboarding"
import type { ComposioConnection } from "@/api/composio"
import templateV2 from "@/api/__fixtures__/onboarding-template-v2.json"

const mocks = vi.hoisted(() => ({
  params: { journey: "journey-1", template: undefined as string | undefined },
  uid: "user-a",
  navigate: vi.fn(),
  setParams: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
  resolve: vi.fn(),
  activate: vi.fn(),
  refetch: vi.fn(),
  journey: {} as Record<string, unknown>,
  agents: [] as Array<Record<string, unknown>>,
  refetchAgents: vi.fn(),
  queuePrefill: vi.fn(),
  connect: vi.fn(),
  openPopup: vi.fn(),
  releaseAuthorization: vi.fn(),
}))

const mutation = (mutate: ReturnType<typeof vi.fn>) => ({
  mutate,
  isPending: false,
})

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [mocks.params, mocks.setParams],
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    dataUpdatedAt: 1,
    isSuccess: true,
    isError: false,
    isPending: false,
    isLoading: false,
    data: {
      id: "google-docs-notion",
      version: 1,
      name: "Google Docs to Notion",
      description: "Move selected documents into Notion.",
      agentName: "Docs agent",
      instructions: "Confirm before writing.",
      requirements: [],
      firstPrompt: "Choose a source.",
    },
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useOnboarding", () => ({
  useOnboardingJourney: () => mocks.journey,
  useOnboardingMutations: () => ({
    create: mutation(mocks.create),
    patch: mutation(mocks.patch),
    resolve: mutation(mocks.resolve),
    activate: mutation(mocks.activate),
  }),
}))
vi.mock("@/hooks/useOnboardingEditor", () => ({
  useOnboardingEditor: () => ({
    view: () => mocks.journey.data,
    terminal: () => undefined,
    pending: () => false,
    error: () => undefined,
    retry: vi.fn(),
    enqueue: (command: {
      kind: string
      slot?: string
      connectionId?: string
      dismissed?: boolean
    }) =>
      new Promise((resolve, reject) => {
        const current = mocks.journey.data as { id: string; revision: number }
        const callbacks = { onSuccess: resolve, onError: reject }
        if (command.kind === "select")
          mocks.resolve(
            {
              journeyId: current.id,
              revision: current.revision,
              slot: command.slot,
              connectionId: command.connectionId,
            },
            callbacks
          )
        else if (command.kind === "dismiss")
          mocks.patch(
            {
              id: current.id,
              revision: current.revision,
              dismissed: command.dismissed,
            },
            callbacks
          )
        else
          mocks.activate(
            { id: current.id, revision: current.revision },
            callbacks
          )
      }),
  }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useConnectComposioApp: () => mutation(mocks.connect),
}))
vi.mock("@/lib/composioConnectFlow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/composioConnectFlow")>()),
  openComposioConnectPopup: mocks.openPopup,
}))
vi.mock("@/hooks/useComposioConnectionCompletion", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/useComposioConnectionCompletion")
  >()),
  releaseComposioAuthorization: mocks.releaseAuthorization,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    dataUpdatedAt: 1,
    isSuccess: true,
    data: { agents: mocks.agents },
    refetch: mocks.refetchAgents,
  }),
}))
vi.mock("@/lib/pendingComposerPrefill", () => ({
  queueComposerPrefill: mocks.queuePrefill,
}))

const account = (id: string, label: string): ComposioConnection => ({
  id,
  label,
  alias: label,
  status: "ACTIVE",
})
const requirement = (
  id: "google-docs" | "notion",
  accounts = [account(`${id}-1`, `${id} account`)]
) => ({
  id,
  label: id === "google-docs" ? "Google Docs" : "Notion",
  kind: "app_connection",
  provider: "composio",
  toolkitSlug: id === "google-docs" ? "googledocs" : "notion",
  required: true,
  status: "unresolved",
  accounts,
})
const journey = (
  stage: "setting_up" | "ready" | "completed" = "setting_up"
) => ({
  dataUpdatedAt: 1,
  isSuccess: true,
  isPending: false,
  isError: false,
  data: {
    id: "journey-1",
    revision: 3,
    stage,
    dismissed: false,
    agentId: "agent-1",
    requirements: [requirement("google-docs"), requirement("notion")],
  },
  refetch: mocks.refetch,
})

describe("TemplateOnboarding", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.openPopup.mockReset().mockReturnValue(null)
    mocks.connect.mockReset()
    localStorage.clear()
    mocks.uid = "user-a"
    mocks.params.journey = "journey-1"
    mocks.params.template = undefined
    mocks.journey = journey()
    mocks.agents = []
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const docsAuthorization = {
    redirectUrl:
      "https://connect.composio.dev/link/docs?attempt=template#resume",
    connectedAccountId: "ca-docs-template",
  }

  it("hands the template authorization to the browser on Desktop", async () => {
    const openExternal = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    mocks.connect.mockResolvedValueOnce(docsAuthorization)
    render(() => <TemplateOnboarding />)

    fireEvent.click(screen.getAllByRole("button", { name: "Connect" })[0])

    expect(mocks.openPopup).not.toHaveBeenCalled()
    expect(mocks.connect).toHaveBeenCalledExactlyOnceWith({
      slug: "googledocs",
    })
    await waitFor(() =>
      expect(openExternal).toHaveBeenCalledExactlyOnceWith(
        docsAuthorization.redirectUrl
      )
    )
    expect(mocks.releaseAuthorization).not.toHaveBeenCalled()
    expect(mocks.resolve).not.toHaveBeenCalled()
    expect(mocks.activate).not.toHaveBeenCalled()
  })

  it("releases a Desktop template attempt when the browser handoff fails", async () => {
    const openExternal = vi.fn(async () => ({ ok: false }))
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    mocks.connect.mockResolvedValueOnce(docsAuthorization)
    render(() => <TemplateOnboarding />)

    fireEvent.click(screen.getAllByRole("button", { name: "Connect" })[0])

    await waitFor(() =>
      expect(mocks.releaseAuthorization).toHaveBeenCalledExactlyOnceWith(
        "user-a",
        docsAuthorization.connectedAccountId
      )
    )
    expect(mocks.resolve).not.toHaveBeenCalled()
  })

  it("leaves a delayed template authorization with its original account", async () => {
    const openExternal = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    const pending = Promise.withResolvers<typeof docsAuthorization>()
    mocks.connect.mockReturnValueOnce(pending.promise)
    render(() => <TemplateOnboarding />)

    fireEvent.click(screen.getAllByRole("button", { name: "Connect" })[0])
    mocks.uid = "user-b"
    pending.resolve(docsAuthorization)

    await waitFor(() =>
      expect(mocks.releaseAuthorization).toHaveBeenCalledExactlyOnceWith(
        "user-a",
        docsAuthorization.connectedAccountId
      )
    )
    expect(openExternal).not.toHaveBeenCalled()
  })

  it.each(["unresolved", "connected"])(
    "requires the third v2 account when Drive is %s",
    (driveStatus) => {
      const current = journey()
      mocks.journey = {
        ...current,
        data: {
          ...current.data,
          templateVersion: 2,
          requirements: templateV2.requirements.map((slot) => ({
            ...slot,
            status: slot.id === "google-drive" ? driveStatus : "connected",
            accounts: [],
            connectionId: slot.id + "-bound",
          })),
        },
      }
      render(() => <TemplateOnboarding />)
      expect(
        screen.getByRole("heading", { name: "Google Drive (find documents)" })
      ).toBeInTheDocument()
      const activate = screen.getByRole("button", { name: "Activate agent" })
      if (driveStatus === "connected") expect(activate).toBeEnabled()
      else expect(activate).toBeDisabled()
    }
  )

  it.each(["pending", "error"])(
    "does not offer duplicate creation while an existing journey is %s",
    (state) => {
      mocks.journey = {
        dataUpdatedAt: 0,
        isSuccess: false,
        isPending: state === "pending",
        isError: state === "error",
        refetch: mocks.refetch,
      }
      render(() => <TemplateOnboarding />)
      expect(
        screen.queryByRole("button", { name: /Create agent/ })
      ).not.toBeInTheDocument()
      if (state === "pending")
        expect(
          screen.getByText("Loading your saved setup…")
        ).toBeInTheDocument()
      else expect(screen.getByRole("alert")).toBeInTheDocument()
    }
  )

  it("opens a completed agent through its real main thread", () => {
    mocks.journey = journey("completed")
    mocks.agents = [{ id: "agent-1", mainThreadId: "thread-9" }]
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: /Open agent/ }))
    flush()
    expect(mocks.queuePrefill).toHaveBeenCalledWith(
      "user-a",
      "thread-9",
      "Choose a source."
    )
    expect(mocks.navigate).toHaveBeenCalledWith("/chat/thread-9")
  })

  it("does not bind a new account until identity verification finishes", () => {
    localStorage.setItem(
      "apps:pending-composio:user-a",
      JSON.stringify([
        { slug: "googledocs", id: "google-docs-1", started: Date.now() },
      ])
    )
    render(() => <TemplateOnboarding />)
    const button = screen.getByRole("button", { name: "Verifying account…" })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    flush()
    expect(mocks.resolve).not.toHaveBeenCalled()
  })

  it("resolves the account explicitly selected for a requirement", () => {
    render(() => <TemplateOnboarding />)
    fireEvent.click(
      screen.getAllByRole("button", { name: "Use this account" })[0]
    )
    flush()
    expect(mocks.resolve).toHaveBeenCalledWith(
      {
        journeyId: "journey-1",
        slot: "google-docs",
        revision: 3,
        connectionId: "google-docs-1",
      },
      expect.any(Object)
    )
  })

  it("shows Settings app identities privately and binds the exact chosen account", () => {
    const data = journey()
    data.data.requirements[0].accounts = [
      {
        id: "ca_work",
        label: "Work",
        alias: "work",
        status: "ACTIVE",
        identity: { name: "Taylor", email: "taylor@example.com" },
      },
      {
        id: "ca_personal",
        label: "Personal",
        alias: "personal",
        status: "ACTIVE",
        identity: { name: "Taylor", email: "personal@example.com" },
      },
      {
        id: "ca_expired",
        label: "Old workspace",
        alias: "old",
        status: "EXPIRED",
      },
    ] as (typeof data.data.requirements)[0]["accounts"]
    mocks.journey = data
    render(() => <TemplateOnboarding />)
    const accounts = within(
      screen.getByRole("group", { name: "Google Docs accounts" })
    )
    expect(accounts.getByText("Work")).toBeInTheDocument()
    expect(accounts.getByText("Personal")).toBeInTheDocument()
    expect(accounts.queryByText("ca_work")).not.toBeInTheDocument()
    expect(accounts.queryByText("taylor@example.com")).not.toBeInTheDocument()
    expect(accounts.getByText("t•••••@example.com")).toBeInTheDocument()
    fireEvent.click(
      accounts.getAllByRole("button", { name: "Reveal account email" })[0]
    )
    flush()
    expect(accounts.getByText("taylor@example.com")).toBeInTheDocument()
    fireEvent.click(
      accounts.getByRole("button", { name: "Hide account email" })
    )
    flush()
    expect(accounts.queryByText("taylor@example.com")).not.toBeInTheDocument()
    expect(
      accounts.getAllByRole("button", { name: "Use this account" })[2]
    ).toBeDisabled()
    fireEvent.click(
      accounts.getAllByRole("button", { name: "Use this account" })[1]
    )
    flush()
    expect(mocks.resolve).toHaveBeenCalledWith(
      {
        journeyId: "journey-1",
        slot: "google-docs",
        revision: 3,
        connectionId: "ca_personal",
      },
      expect.any(Object)
    )
  })

  it("keeps the selected identity visible after binding", () => {
    const data = journey()
    Object.assign(data.data.requirements[0], {
      status: "connected",
      connectionId: "ca_selected",
      accounts: [
        { id: "ca_selected", status: "ACTIVE", alias: "Work", label: "Work" },
        { id: "ca_other", status: "ACTIVE", alias: "Other", label: "Other" },
      ],
    })
    mocks.journey = data
    render(() => <TemplateOnboarding />)
    const accounts = within(
      screen.getByRole("group", { name: "Google Docs accounts" })
    )
    expect(accounts.getByText("Work")).toBeInTheDocument()
    expect(accounts.getByText("Selected account")).toBeInTheDocument()
    expect(accounts.queryByText("Other")).not.toBeInTheDocument()
  })

  it("masks the prior account journey while the switched identity loads", () => {
    mocks.uid = "user-b"
    mocks.journey = {
      dataUpdatedAt: 0,
      isSuccess: false,
      isPending: true,
      isError: false,
      refetch: mocks.refetch,
    }
    render(() => <TemplateOnboarding />)
    expect(screen.queryByText("Docs agent")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Create agent/ })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Loading your saved setup…")).toBeInTheDocument()
  })
  it("opens the agent automatically only after activation succeeds", async () => {
    mocks.agents = [{ id: "agent-1", mainThreadId: "thread-9" }]
    const ready = journey()
    ready.data.requirements.forEach((r) => {
      r.status = "connected"
    })
    mocks.journey = ready
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: "Activate agent" }))
    flush()
    expect(mocks.navigate).not.toHaveBeenCalled()
    const callbacks = mocks.activate.mock.calls[0][1]
    callbacks.onSuccess({ ...ready.data, stage: "ready", revision: 4 })
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/chat/thread-9")
    )
    expect(mocks.queuePrefill).toHaveBeenCalledWith(
      "user-a",
      "thread-9",
      "Choose a source."
    )
  })

  it("refreshes the agent list when its chat is not cached yet", async () => {
    mocks.refetchAgents.mockResolvedValue({
      data: { agents: [{ id: "agent-1", mainThreadId: "fresh-thread" }] },
    })
    mocks.journey = journey("ready")
    // Activation is exercised separately; this is the saved-ready retry path.
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: "Open agent" }))
    flush()
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/chat/fresh-thread")
    )
  })

  it("never substitutes an agent ID for a missing chat thread", async () => {
    mocks.journey = journey("ready")
    mocks.refetchAgents.mockResolvedValue({ data: { agents: [] } })
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: "Open agent" }))
    flush()
    await waitFor(() => expect(mocks.refetchAgents).toHaveBeenCalled())
    await Promise.resolve()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("leaves setup only after finish-later is acknowledged", async () => {
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: "I'll finish later" }))
    flush()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.patch.mock.calls[0][0]).toEqual({
      id: "journey-1",
      revision: 3,
      dismissed: true,
    })
    mocks.patch.mock.calls[0][1].onSuccess({
      ...journey().data,
      dismissed: true,
      revision: 4,
    })
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
  })

  it("stays in setup when saving finish-later fails", async () => {
    render(() => <TemplateOnboarding />)
    fireEvent.click(screen.getByRole("button", { name: "I'll finish later" }))
    flush()
    mocks.patch.mock.calls[0][1].onError(new Error("offline"))
    await Promise.resolve()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("hands activation back to the onboarding flow when embedded", async () => {
    const onActivated = vi.fn()
    const ready = journey()
    ready.data.requirements.forEach((r) => {
      r.status = "connected"
    })
    mocks.journey = ready
    render(() => <TemplateOnboarding embedded onActivated={onActivated} />)
    fireEvent.click(screen.getByRole("button", { name: "Activate agent" }))
    flush()
    mocks.activate.mock.calls[0][1].onSuccess({
      ...ready.data,
      stage: "ready",
      revision: 4,
    })
    await waitFor(() => expect(onActivated).toHaveBeenCalledOnce())
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(screen.queryByRole("main")).not.toBeInTheDocument()
  })

  it("lets the onboarding flow decide where finish-later goes", async () => {
    const onFinishLater = vi.fn()
    render(() => <TemplateOnboarding embedded onFinishLater={onFinishLater} />)
    fireEvent.click(screen.getByRole("button", { name: "I'll finish later" }))
    flush()
    mocks.patch.mock.calls[0][1].onSuccess({
      ...journey().data,
      dismissed: true,
      revision: 4,
    })
    await waitFor(() => expect(onFinishLater).toHaveBeenCalledOnce())
    expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
