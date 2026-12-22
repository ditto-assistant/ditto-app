import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { type Accessor, createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalWelcome from "./ConversationalWelcome"
import {
  claimSetupSteps,
  publishSetupSteps,
} from "./conversationalOnboardingState"
import { resetSetupFollowUps } from "./setupFollowUp"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/components/onboarding/useAcceptTerms", () => ({
  useAcceptTerms: () => ({
    tos: {
      tos: { id: 1, content: "The full Terms text" },
      status: { has_accepted: true, ever_accepted: true },
      error: null,
    },
    loading: () => false,
    saving: () => false,
    saveError: () => null,
    setSaveError: vi.fn(),
    accept: vi.fn(async () => true),
    decline: vi.fn(),
  }),
}))
// The setup record as the setup chat reads it: a saved answer lands in it
// at once, as the browser's mirror does.
const setup = vi.hoisted(() => ({
  steps: {} as Record<string, "completed" | "skipped">,
  publish: (_steps: Record<string, "completed" | "skipped">) => {},
}))
const patch = vi.hoisted(() => ({
  mutate: vi.fn(async (body: { steps?: Record<string, string> }) => {
    setup.publish({
      ...setup.steps,
      ...(body.steps as Record<string, "completed" | "skipped">),
    })
    return {}
  }),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => patch,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/components/AIDataConsentDetails", () => ({
  AIDataConsentDetails: () => <p>What AI providers receive</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
const card = vi.hoisted(() => ({
  connected: (() => []) as () => unknown[],
  returned: vi.fn(),
  stale: false,
  pending: (() => false) as () => boolean,
}))
vi.mock("@/components/apps/GoogleWorkspaceBundle", () => ({
  useGoogleWorkspaceBundle: () => ({
    isPending: () => false,
    isError: () => false,
    summary: () => ({
      apps: ["googlesuper", "gmail", "googlecalendar", "googledrive"].map(
        (slug, i) => ({
          slug,
          name: ["Google Super", "Gmail", "Google Calendar", "Google Drive"][i],
          iconUrl: "",
          connections: [
            { id: slug, status: "ACTIVE", needsReconnect: card.stale },
          ],
          connectionStatus: card
            .connected()
            .some((a) => (a as { slug: string }).slug === slug)
            ? "connected"
            : "available",
        })
      ),
    }),
  }),
}))
vi.mock("@/components/chat-message/ChatComposioConnectButton", () => ({
  ChatComposioConnectButton: (props: {
    slug: string
    reply: boolean
    onStart: () => void
    children: never
  }) => (
    <button
      onClick={props.onStart}
      data-testid={"connect-" + props.slug}
      data-reply={String(props.reply)}
    >
      {props.children}
    </button>
  ),
}))
const mocks = vi.hoisted(() => ({
  notifyError: vi.fn(),
  post: vi.fn(async (kind: string) => ({
    kind,
    messageId: "m1",
    threadId: "main",
    created: true,
  })),
  invalidateConversation: vi.fn(),
  openMainAgent: vi.fn(),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/api/onboardingNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingNotifications")>()),
  postOnboardingNotification: mocks.post,
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: mocks.invalidateConversation,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMainAgent: mocks.openMainAgent }),
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  useComposioConnectionCompletion: vi.fn(),
  markComposioAuthorizationReturned: card.returned,
  pendingComposioAppConnect: (_uid: string, slug: string) =>
    card.pending() && slug === "gmail"
      ? { id: slug, authorizing: false, notFinished: true }
      : undefined,
}))
vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <p>Provider keys form</p>,
}))

function startSetup(steps: Record<string, "completed" | "skipped"> = {}) {
  const owner = claimSetupSteps()
  setup.publish = (next) => {
    setup.steps = next
    publishSetupSteps(owner, { uid: "u1", steps: next })
  }
  setup.publish({ terms: "completed", ...steps })
}

const renderSetup = () => render(() => <ConversationalWelcome phase="agreed" />)

describe("inbox-first setup (DITTO-2777)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSetupFollowUps()
    setTestFlags({ inbox_first_setup: true })
    card.connected = () => []
    card.pending = () => false
    card.stale = false
    patch.mutate.mockImplementation(async (body) => {
      setup.publish({
        ...setup.steps,
        ...(body.steps as Record<string, "completed" | "skipped">),
      })
      return {}
    })
    mocks.post.mockImplementation(async (kind: string) => ({
      kind,
      messageId: "m1",
      threadId: "main",
      created: true,
    }))
  })

  it("asks about email and calendar first and offers both Gmail and Google Calendar", () => {
    startSetup()
    renderSetup()
    expect(
      screen.getByText("Thanks! Can I help with your email or calendar?")
    ).toBeInTheDocument()
    expect(
      screen
        .getByTestId("setup-inbox")
        .querySelectorAll(".ditto-welcome__bubble")
    ).toHaveLength(1)
    expect(screen.queryByText("Google Super")).toBeNull()
    expect(screen.getByRole("switch", { name: "Gmail" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(
      screen.getByRole("switch", { name: "Google Calendar" })
    ).toHaveAttribute("aria-checked", "true")
    expect(screen.getByTestId("connect-gmail")).toHaveAttribute(
      "data-reply",
      "false"
    )
    expect(
      screen.getByRole("button", { name: "No, I'm good" })
    ).toBeInTheDocument()
    // No static starter line on this path.
    expect(document.body.textContent).not.toContain("Ask me anything")
    expect(screen.getByTestId("onboarding-skip")).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it("leaves the welcome as it was with the flag off", () => {
    setTestFlags({})
    startSetup()
    renderSetup()
    expect(
      screen.getByText("Thanks! Ask me anything to get started.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it("closes setup on decline without requesting another setup card", async () => {
    startSetup()
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      completed: true,
      steps: { inbox: "skipped" },
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByTestId("setup-inbox-answer")).toHaveTextContent(
      "No, I'm good"
    )
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("asks for nothing until the answer is saved, and its retry carries on", async () => {
    startSetup()
    patch.mutate.mockRejectedValueOnce(new Error("offline"))
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0]?.[2]).toMatchObject({
      operation: "Couldn't save your answer",
      where: "Setup chat › Email & calendar",
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(mocks.openMainAgent).not.toHaveBeenCalled()

    mocks.notifyError.mock.calls[0]?.[2].onRetry()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledTimes(2)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it("offers only selected grants, including optional Google services", async () => {
    startSetup()
    renderSetup()
    await fireEvent.click(screen.getByText("More apps"))
    expect(
      screen.getByRole("switch", { name: "Google Drive" })
    ).toHaveAttribute("aria-checked", "false")
    await fireEvent.click(screen.getByText("Select all"))
    expect(
      screen.getByRole("switch", { name: "Google Drive" })
    ).toHaveAttribute("aria-checked", "true")
    await fireEvent.click(screen.getByText("Clear all"))
    expect(screen.queryByTestId("connect-gmail")).toBeNull()
    await fireEvent.click(
      screen.getByRole("switch", { name: "Google Calendar" })
    )
    expect(screen.getByTestId("connect-googlecalendar")).toBeInTheDocument()
  })
  it("distinguishes an empty eligible catalog from a failed load", () => {
    startSetup()
    card.stale = true
    card.connected = () =>
      ["gmail", "googlecalendar", "googledrive"].map((slug) => ({ slug }))
    renderSetup()
    expect(screen.getByText("Unavailable for this account")).toBeInTheDocument()
    expect(screen.getByTestId("setup-inbox-decline")).toBeInTheDocument()
    expect(patch.mutate).not.toHaveBeenCalled()
  })
  it("does not finish setup on a stale connected catalog row", async () => {
    startSetup()
    card.stale = true
    card.connected = () => [{ slug: "gmail" }]
    renderSetup()
    await Promise.resolve()
    expect(patch.mutate).not.toHaveBeenCalled()
    expect(screen.queryByText("Done")).toBeNull()
    expect(screen.getByTestId("connect-googlecalendar")).toBeInTheDocument()
  })
  it("keeps setup mounted until the scan verification settles", async () => {
    startSetup()
    const [pending, setPending] = createSignal(true)
    card.pending = pending
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "gmail" }])
    await Promise.resolve()
    expect(patch.mutate).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(card.returned).toHaveBeenCalledWith("u1", "gmail")
    )
    setPending(false)
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
  })
  it("steps through selected grants without finishing after the first", async () => {
    startSetup()
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    await fireEvent.click(screen.getByTestId("connect-gmail"))
    setConnected([{ slug: "gmail" }])
    await waitFor(() =>
      expect(screen.getByTestId("connect-googlecalendar")).toBeInTheDocument()
    )
    expect(patch.mutate).not.toHaveBeenCalled()
    setConnected([{ slug: "gmail" }, { slug: "googlecalendar" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledWith({
      completed: true,
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-gmail": "completed",
        "inbox-calendar": "completed",
      },
    })
  })
  it("takes a Gmail connection as the answer, without an encryption request", async () => {
    startSetup()
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    expect(patch.mutate).not.toHaveBeenCalled()
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      completed: true,
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-gmail": "completed",
      },
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByTestId("setup-inbox-connected")).toHaveTextContent(
      "Gmail is connected."
    )
  })

  it("takes a Google Calendar connection as the answer too", async () => {
    startSetup()
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "googlecalendar" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      completed: true,
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-calendar": "completed",
      },
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByTestId("setup-inbox-connected")).toHaveTextContent(
      "Google Calendar is connected."
    )
  })

  it("persists a second starter app connected after the first while completing setup once", async () => {
    startSetup()
    let release!: () => void
    patch.mutate.mockImplementationOnce(
      (body) =>
        new Promise((resolve) => {
          release = () => {
            setup.publish({
              ...setup.steps,
              ...(body.steps as Record<string, "completed" | "skipped">),
            })
            resolve({})
          }
        })
    )
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(patch.mutate).toHaveBeenCalledOnce())
    setConnected([{ slug: "gmail" }, { slug: "googlecalendar" }])
    await waitFor(() => expect(patch.mutate).toHaveBeenCalledTimes(2))
    release()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate.mock.calls.map(([body]) => body)).toEqual([
      {
        completed: true,
        steps: {
          apps: "completed",
          inbox: "completed",
          "inbox-gmail": "completed",
        },
      },
      { steps: { "inbox-calendar": "completed" } },
    ])
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it("reports a failed second starter-app step write with a retry", async () => {
    startSetup()
    let releaseFirst!: () => void
    patch.mutate.mockImplementationOnce(
      (body) =>
        new Promise((resolve) => {
          releaseFirst = () => {
            setup.publish({
              ...setup.steps,
              ...(body.steps as Record<string, "completed" | "skipped">),
            })
            resolve({})
          }
        })
    )
    patch.mutate.mockRejectedValueOnce(new Error("offline"))
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(patch.mutate).toHaveBeenCalledOnce())
    setConnected([{ slug: "gmail" }, { slug: "googlecalendar" }])
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0]?.[2]).toMatchObject({
      operation: "Couldn't save your answer",
      where: "Setup chat › Email & calendar",
      onRetry: expect.any(Function),
    })
    releaseFirst()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
  })

  it("answers the inbox question once when Gmail connects during a no", async () => {
    startSetup()
    // The no is still saving when Gmail reports connected.
    let release!: () => void
    patch.mutate.mockImplementationOnce(
      (body) =>
        new Promise((resolve) => {
          release = () => {
            setup.publish({
              ...setup.steps,
              ...(body.steps as Record<string, "completed" | "skipped">),
            })
            resolve({})
          }
        })
    )
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(patch.mutate).toHaveBeenCalledTimes(2))
    release()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate.mock.calls.map(([body]) => body)).toEqual([
      { completed: true, steps: { inbox: "skipped" } },
      { steps: { "inbox-gmail": "completed" } },
    ])
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it.each(["completed", "skipped"] as const)(
    "never replays a setup-only notification for a saved %s answer",
    async (inbox) => {
      startSetup({ inbox })
      renderSetup()
      await Promise.resolve()
      expect(patch.mutate).not.toHaveBeenCalled()
      expect(mocks.post).not.toHaveBeenCalled()
    }
  )
})
