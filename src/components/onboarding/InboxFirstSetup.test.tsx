import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { type Accessor, createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ENCRYPTION_OFFER, INBOX_DECLINED } from "@/api/onboardingNotifications"
import { setTestFlags } from "@/test/featureFlags"
import { DittoHTTPError } from "@/types/errors"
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
    const what = screen.getByTestId("setup-inbox-what")
    expect(what).toHaveTextContent(
      "If you connect Gmail or Google Calendar, I'll go through your recent mail or upcoming schedule and tell you what needs you"
    )
    expect(what).toHaveTextContent("search, draft, or schedule when you ask")
    expect(what).toHaveTextContent(
      "I check with you before I send, delete or change anything"
    )
    // The Gmail/Calendar access reads and writes, so nothing calls it read-only.
    expect(document.body.textContent).not.toMatch(/read-only|read only/i)
    expect(card.rendered).toEqual(["gmail", "googlecalendar"])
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

  it("saves a no, then has Ditto offer the chat apps in Main", async () => {
    startSetup()
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { inbox: "skipped" },
    })
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(INBOX_DECLINED)
    // The server checks the saved step, so the follow-up is asked after it.
    expect(patch.mutate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.post.mock.invocationCallOrder[0]
    )
    // The card has no live event: Main is fetched again.
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("main")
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
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(INBOX_DECLINED)
  })

  it("retries only the follow-up when that is what failed", async () => {
    startSetup()
    mocks.post.mockRejectedValueOnce(new DittoHTTPError(503, "unavailable"))
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0]?.[2]).toMatchObject({
      operation: "Ditto couldn't follow up",
    })
    mocks.notifyError.mock.calls[0]?.[2].onRetry()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    // The answer was saved once; only the follow-up was asked again.
    expect(patch.mutate).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })

  it("takes a Gmail connection as the answer, then offers memory encryption", async () => {
    startSetup()
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    expect(patch.mutate).not.toHaveBeenCalled()
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-gmail": "completed",
      },
    })
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(ENCRYPTION_OFFER)
    expect(screen.getByTestId("setup-inbox-connected")).toHaveTextContent(
      "Gmail is connected. Scanning your recent inbox now — the first pass usually takes 15–30 seconds."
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
      steps: {
        apps: "completed",
        inbox: "completed",
        "inbox-calendar": "completed",
      },
    })
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(ENCRYPTION_OFFER)
    expect(screen.getByTestId("setup-inbox-connected")).toHaveTextContent(
      "Google Calendar is connected."
    )
  })

  it("persists a second starter app connected after the first while keeping the follow-up one-shot", async () => {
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
        steps: {
          apps: "completed",
          inbox: "completed",
          "inbox-gmail": "completed",
        },
      },
      { steps: { "inbox-calendar": "completed" } },
    ])
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(ENCRYPTION_OFFER)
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
    await Promise.resolve()
    release()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { inbox: "skipped" },
    })
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(INBOX_DECLINED)
  })

  it("goes on into Main and settles encryption when the offer is unavailable", async () => {
    startSetup()
    mocks.post.mockRejectedValueOnce(new DittoHTTPError(404, "not found"))
    const [connected, setConnected] = createSignal<unknown[]>([])
    card.connected = connected as Accessor<unknown[]>
    renderSetup()
    setConnected([{ slug: "gmail" }])
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(mocks.notifyError).not.toHaveBeenCalled()
    // Nobody can answer an encryption card that never comes: setup does not wait on it.
    expect(patch.mutate).toHaveBeenLastCalledWith({
      steps: { encryption: "skipped" },
    })
  })

  it("records messaging and encryption skipped when the chat apps card is unavailable", async () => {
    startSetup()
    mocks.post.mockRejectedValueOnce(new DittoHTTPError(404, "not found"))
    renderSetup()
    await fireEvent.click(screen.getByRole("button", { name: "No, I'm good" }))
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(patch.mutate.mock.calls.map(([body]) => body)).toEqual([
      { steps: { inbox: "skipped" } },
      { steps: { messaging: "skipped", encryption: "skipped" } },
    ])
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("asks for a missing follow-up once after a reload, and not again on a remount", async () => {
    startSetup({ inbox: "skipped" })
    const first = renderSetup()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    // Already saved: only the follow-up is asked for.
    expect(patch.mutate).not.toHaveBeenCalled()
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(INBOX_DECLINED)
    first.unmount()

    // Moving into Main mounts the setup chat again before Ditto's message
    // arrives; the delivered follow-up is not asked for twice.
    renderSetup()
    await Promise.resolve()
    expect(mocks.post).toHaveBeenCalledOnce()
  })

  it("asks for the follow-up when the saved answer arrives after the chat mounts", async () => {
    // The setup record loads after the setup chat (or the person answered on
    // another device): the question shows first, then the saved no arrives.
    startSetup()
    renderSetup()
    expect(screen.getByTestId("setup-inbox-actions")).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()

    setup.publish({ ...setup.steps, inbox: "skipped" })
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    // Already saved elsewhere: only the follow-up is asked for, once.
    expect(patch.mutate).not.toHaveBeenCalled()
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(INBOX_DECLINED)

    // Later changes to the setup record do not ask again.
    setup.publish({ ...setup.steps, messaging: "skipped" })
    await Promise.resolve()
    expect(mocks.post).toHaveBeenCalledOnce()
  })

  it("asks once per mount when that follow-up fails, leaving the retry to the person", async () => {
    startSetup()
    mocks.post.mockRejectedValueOnce(new DittoHTTPError(503, "unavailable"))
    renderSetup()
    setup.publish({ ...setup.steps, inbox: "skipped" })
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.post).toHaveBeenCalledOnce()

    // Not delivered, but another change to the setup record is no new answer.
    setup.publish({ ...setup.steps, messaging: "skipped" })
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.post).toHaveBeenCalledOnce()

    // The error's retry still asks.
    mocks.notifyError.mock.calls[0]?.[2].onRetry()
    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })
})
