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
// The card has its own tests; here it reports what it was given and draws
// the footer with the apps the test calls connected.
const card = vi.hoisted(() => ({
  connected: (() => []) as () => unknown[],
  rendered: [] as string[],
  flag: undefined as string | undefined,
  title: undefined as string | undefined,
}))
vi.mock("@/components/chat-message/ChatAppConnectionsCard", () => ({
  ChatAppConnectionsCard: (props: {
    apps: { slug: string }[]
    flag?: string
    title?: string
    footer?: (connected: () => unknown[]) => unknown
  }) => {
    card.rendered = props.apps.map((app) => app.slug)
    card.flag = props.flag
    card.title = props.title
    return (
      <section data-testid="chat-app-connections">
        {props.footer?.(() => card.connected()) as never}
      </section>
    )
  },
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
    expect(card.rendered).toEqual(["googlesuper", "gmail", "googlecalendar"])
    expect(card.flag).toBe("inbox_first_setup")
    expect(card.title).toBe("Email & calendar")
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

  it("takes a Google Super connection as the answer, without an encryption request", async () => {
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
      "Google Super is connected."
    )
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
