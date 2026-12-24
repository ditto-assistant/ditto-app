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
  pendingId: "googlesuper",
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
    card.pending() && slug === "googlesuper"
      ? { id: card.pendingId, authorizing: false, notFinished: true }
      : undefined,
}))
vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <p>Provider keys form</p>,
}))
// Exposure reports (DITTO-2989) have their own tests (setupVariant.test.tsx).
vi.mock("@/api/featureRollouts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/featureRollouts")>()),
  requestRolloutAssignment: vi.fn(async () => null),
  reportRolloutExposure: vi.fn(async () => "done"),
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
    card.pendingId = "googlesuper"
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

  it("offers one optional Google services action", () => {
    startSetup()
    renderSetup()
    expect(
      screen.getByText(
        "I can help with your inbox, schedule, and files. You choose what I can access when Google asks."
      )
    ).toBeInTheDocument()
    expect(
      screen
        .getByTestId("setup-inbox")
        .querySelectorAll(".ditto-welcome__bubble")
    ).toHaveLength(1)
    expect(screen.queryByText("Google Super")).toBeNull()
    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.getByTestId("connect-googlesuper")).toHaveAttribute(
      "data-reply",
      "false"
    )
    expect(
      screen.getByRole("button", { name: "Maybe later" })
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
    await fireEvent.click(screen.getByRole("button", { name: "Maybe later" }))
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      completed: true,
      steps: { inbox: "skipped" },
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByTestId("setup-inbox-answer")).toHaveTextContent(
      "Maybe later"
    )
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("asks for nothing until the answer is saved, and its retry carries on", async () => {
    startSetup()
    patch.mutate.mockRejectedValueOnce(new Error("offline"))
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "Maybe later" }))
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

  it("expands the service names without changing access", async () => {
    startSetup()
    renderSetup()
    const toggle = screen.getByRole("button", {
      name: /Google services, Gmail/,
    })
    await fireEvent.click(toggle)
    expect(screen.getByText("Meet")).toBeVisible()
    expect(screen.getByText(/full permission list/)).toBeVisible()
    expect(screen.queryByRole("switch")).toBeNull()
    await fireEvent.click(toggle)
    expect(screen.queryByText("Meet")).toBeNull()
    expect(patch.mutate).not.toHaveBeenCalled()
  })
  it("distinguishes an empty eligible catalog from a failed load", () => {
    startSetup()
    card.stale = true
    card.connected = () => ["googlesuper"].map((slug) => ({ slug }))
    renderSetup()
    expect(screen.getByText("Unavailable for this account")).toBeInTheDocument()
    expect(screen.getByTestId("setup-inbox-decline")).toBeInTheDocument()
    expect(patch.mutate).not.toHaveBeenCalled()
  })
  it("does not finish setup on a stale connected catalog row", async () => {
    startSetup()
    card.stale = true
    card.connected = () => [{ slug: "googlesuper" }]
    renderSetup()
    await Promise.resolve()
    expect(patch.mutate).not.toHaveBeenCalled()
    expect(screen.queryByText("Done")).toBeNull()
    expect(screen.queryByTestId("connect-googlesuper")).toBeNull()
  })
  it("does not consume a different active account after an unfinished attempt", async () => {
    startSetup()
    card.pendingId = "new-account"
    card.pending = () => true
    card.connected = () => [{ slug: "googlesuper" }]
    renderSetup()
    await Promise.resolve()
    expect(card.returned).not.toHaveBeenCalled()
    expect(patch.mutate).not.toHaveBeenCalled()
    expect(screen.getByTestId("connect-googlesuper")).toBeVisible()
  })
  it("keeps setup mounted until connection verification settles", async () => {
    startSetup()
    const [pending, setPending] = createSignal(true)
    card.pending = pending
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "googlesuper" }])
    await Promise.resolve()
    expect(patch.mutate).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(card.returned).toHaveBeenCalledWith("u1", "googlesuper")
    )
    setPending(false)
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
  })
  it("takes a bundle connection as the answer, without an encryption request", async () => {
    startSetup()
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    expect(patch.mutate).not.toHaveBeenCalled()
    setConnected([{ slug: "googlesuper" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      completed: true,
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-googlesuper": "completed",
      },
    })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByTestId("setup-inbox-connected")).toHaveTextContent(
      "Google services are connected."
    )
  })

  it("does not infer bundle access from standalone connections", async () => {
    startSetup()
    card.connected = () => [{ slug: "gmail" }, { slug: "googlecalendar" }]
    renderSetup()
    await Promise.resolve()
    expect(screen.getByTestId("connect-googlesuper")).toBeVisible()
    expect(patch.mutate).not.toHaveBeenCalled()
  })
  it("answers the inbox question once when Google connects during a no", async () => {
    startSetup()
    // The no is still saving when Google reports connected.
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
    await fireEvent.click(screen.getByRole("button", { name: "Maybe later" }))
    setConnected([{ slug: "googlesuper" }])
    await Promise.resolve()
    release()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate.mock.calls.map(([body]) => body)).toEqual([
      { completed: true, steps: { inbox: "skipped" } },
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
