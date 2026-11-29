import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ENCRYPTION_OFFER } from "@/api/onboardingNotifications"
import { ConnectorSchema } from "@/api/connectors"
import {
  isEncryptionSetupCard,
  messagingAppsCardApps,
} from "@/lib/systemNotificationEvent"
import { setTestFlags } from "@/test/featureFlags"
import {
  claimSetupSteps,
  publishSetupSteps,
  setConversationalOnboarding,
} from "./conversationalOnboardingState"
import MessagingAppsCard from "./MessagingAppsCard"
import { resetSetupFollowUps } from "./setupFollowUp"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
// The account's connector catalog, as the setup chat reads it.
const catalog = vi.hoisted(() => ({
  connectors: [] as unknown[],
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return catalog.connectors
    },
  }),
}))
const setup = vi.hoisted(() => ({
  publish: (_steps: Record<string, "completed" | "skipped">) => {},
  steps: {} as Record<string, "completed" | "skipped">,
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
const card = vi.hoisted(() => ({
  rendered: [] as string[],
  connected: [] as unknown[],
  flag: undefined as string | undefined,
}))
vi.mock("@/components/chat-message/ChatAppConnectionsCard", () => ({
  ChatAppConnectionsCard: (props: {
    apps: { slug: string; name: string }[]
    flag?: string
    footer?: (connected: () => unknown[]) => unknown
  }) => {
    card.rendered = props.apps.map((app) => app.slug)
    card.flag = props.flag
    return (
      <section data-testid="chat-app-connections">
        {props.footer?.(() => card.connected) as never}
      </section>
    )
  },
}))
const mocks = vi.hoisted(() => ({
  notifyError: vi.fn(),
  invalidateConversation: vi.fn(),
  post: vi.fn(async (kind: string) => ({
    kind,
    messageId: "m1",
    threadId: "main",
    created: true,
  })),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: mocks.invalidateConversation,
  }),
}))
vi.mock("@/api/onboardingNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingNotifications")>()),
  postOnboardingNotification: mocks.post,
}))

const connector = (id: string, extra: Record<string, unknown> = {}) =>
  ConnectorSchema.parse({
    id,
    name: id.toUpperCase(),
    authKind: "oauth",
    ...extra,
  })

function inSetup(steps: Record<string, "completed" | "skipped"> = {}) {
  setConversationalOnboarding({ uid: "u1", stage: "chat" })
  const owner = claimSetupSteps()
  setup.publish = (next) => {
    setup.steps = next
    publishSetupSteps(owner, { uid: "u1", steps: next })
  }
  setup.publish({ terms: "completed", inbox: "skipped", ...steps })
}

const OFFERED = ["telegram", "whatsapp", "slack", "discord", "groupme"]

describe("MessagingAppsCard (DITTO-2777)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSetupFollowUps()
    setTestFlags({ inbox_first_setup: true, chat_connectors: true })
    card.connected = []
    card.rendered = []
    catalog.connectors = [
      connector("slack"),
      connector("telegram"),
      connector("discord", { comingSoon: true }),
      connector("whatsapp", { enabled: false }),
      connector("googlemessages"),
    ]
  })
  afterEach(() => {
    setConversationalOnboarding(null, { teardown: true })
  })

  it("offers only the listed apps this account can connect, in the server's order", () => {
    inSetup()
    render(() => <MessagingAppsCard apps={OFFERED} />)
    // WhatsApp is off for the account, Discord is coming soon, GroupMe is not
    // in its catalog, and Google Messages was not offered.
    expect(card.rendered).toEqual(["telegram", "slack"])
    expect(card.flag).toBe("inbox_first_setup")
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument()
  })

  it("draws nothing with inbox-first setup off", () => {
    setTestFlags({ chat_connectors: true })
    inSetup()
    render(() => <MessagingAppsCard apps={OFFERED} />)
    expect(screen.queryByTestId("messaging-apps-card")).toBeNull()
    expect(card.rendered).toEqual([])
  })

  it("records the messaging step, then asks for optional memory encryption", async () => {
    inSetup()
    render(() => <MessagingAppsCard apps={OFFERED} />)
    await fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { apps: "skipped", messaging: "skipped" },
    })
    expect(mocks.post).toHaveBeenCalledWith(ENCRYPTION_OFFER)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("main")
    expect(patch.mutate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.post.mock.invocationCallOrder[0]
    )
    // Answered: Ditto's message stays, the card goes.
    expect(screen.queryByTestId("messaging-apps-card")).toBeNull()
  })

  it("records a connected app as the answer once one is connected", async () => {
    inSetup()
    card.connected = [{ slug: "telegram" }]
    render(() => <MessagingAppsCard apps={OFFERED} />)
    await fireEvent.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { apps: "completed", messaging: "completed" },
    })
    expect(mocks.post).toHaveBeenCalledWith(ENCRYPTION_OFFER)
  })

  it("answers the step itself when none of the apps can be connected here", async () => {
    inSetup()
    catalog.connectors = [connector("googlemessages")]
    render(() => <MessagingAppsCard apps={OFFERED} />)
    // Nothing to ask: no empty card, and setup moves on to encryption.
    expect(screen.queryByTestId("messaging-apps-card")).toBeNull()
    await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { apps: "skipped", messaging: "skipped" },
    })
    expect(mocks.post).toHaveBeenCalledWith(ENCRYPTION_OFFER)
  })

  it("draws nothing once setup is over, or the step is answered", () => {
    inSetup({ messaging: "skipped" })
    const answered = render(() => <MessagingAppsCard apps={OFFERED} />)
    expect(screen.queryByTestId("messaging-apps-card")).toBeNull()
    answered.unmount()

    setConversationalOnboarding(null, { teardown: true })
    render(() => <MessagingAppsCard apps={OFFERED} />)
    expect(screen.queryByTestId("messaging-apps-card")).toBeNull()
  })
})

describe("messagingAppsCardApps", () => {
  it("reads the apps of a messaging_apps card and nothing else", () => {
    expect(
      messagingAppsCardApps(
        JSON.stringify({ kind: "messaging_apps", data: { apps: OFFERED } })
      )
    ).toEqual(OFFERED)
    for (const content of [
      "not json",
      JSON.stringify({ kind: "encryption_setup" }),
      JSON.stringify({ kind: "messaging_apps" }),
      JSON.stringify({ kind: "messaging_apps", data: { apps: [] } }),
      JSON.stringify({ kind: "messaging_apps", data: { apps: "slack" } }),
    ])
      expect(messagingAppsCardApps(content)).toBeNull()
  })

  it("keeps only connector ids, once each, five at most", () => {
    expect(
      messagingAppsCardApps(
        JSON.stringify({
          kind: "messaging_apps",
          data: {
            apps: [
              "slack",
              "slack",
              "../settings",
              "Telegram",
              7,
              "a",
              "b",
              "c",
              "d",
              "e",
            ],
          },
        })
      )
    ).toEqual(["slack", "a", "b", "c", "d"])
  })
})

describe("isEncryptionSetupCard", () => {
  it("matches encryption_setup cards and rejects everything else", () => {
    expect(
      isEncryptionSetupCard(JSON.stringify({ kind: "encryption_setup" }))
    ).toBe(true)
    expect(
      isEncryptionSetupCard(
        JSON.stringify({ kind: "messaging_apps", data: { apps: OFFERED } })
      )
    ).toBe(false)
    expect(isEncryptionSetupCard("not json")).toBe(false)
  })
})
