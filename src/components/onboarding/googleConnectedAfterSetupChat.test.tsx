import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  OnboardingProfilePatch,
  OnboardingStepResolution,
} from "@/api/onboardingProfile"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import {
  markWelcomeOnScreen,
  setConversationalOnboarding,
} from "./conversationalOnboardingState"
import SetupConversation from "./SetupConversation"

/**
 * DITTO-2779: a Google connection queues Ditto's own turn in Main as it
 * completes. That first message replaces Main's empty state, and with it the
 * setup chat, often before the catalog shows the new connection. The
 * controller, setup chat, picker, connection completion and catalog query
 * are real; only the network and the account are not.
 */

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ isLoading: () => false, hasAccepted: () => true }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
const surfaces = vi.hoisted(() => ({
  openNewChat: vi.fn(),
  openMainAgent: vi.fn(),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => surfaces,
}))
vi.mock("@/lib/toast", () => ({
  toast: Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/components/chat-message/ChatComposioConnectButton", () => ({
  ChatComposioConnectButton: () => <button>Connect Google services</button>,
}))
vi.mock("./SetupNameStep", () => ({
  default: () => null,
  useSetupNameStep: () => ({ holding: () => false }),
}))
vi.mock("./SetupEmailStep", () => ({
  default: () => null,
  useSetupEmailStep: () => ({ holding: () => false }),
}))

const [steps, setSteps] = createSignal<
  Readonly<Record<string, OnboardingStepResolution>>
>({})
const [finished, setFinished] = createSignal(false)
const patch = vi.hoisted(() => ({ mutate: vi.fn() }))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => patch,
}))

type Connection = { id: string; status: string; needsReconnect?: boolean }
const app = (slug: string, connections: Connection[]) => ({
  slug,
  name: slug,
  iconUrl: "",
  connections,
  connectionStatus: connections.length ? "connected" : "available",
})
const api = vi.hoisted(() => ({ list: vi.fn(), complete: vi.fn() }))
vi.mock("@/api/composio", async (original) => ({
  ...(await original<typeof import("@/api/composio")>()),
  listComposioApps: api.list,
  completeComposioConnection: api.complete,
}))
const catalog = (super_: Connection[], gmail: Connection[] = []) => ({
  ok: { apps: [app("googlesuper", super_), app("gmail", gmail)] },
  err: null,
})
const ACTIVE = [{ id: "ca_1", status: "ACTIVE" }]

const PENDING_KEY = "apps:pending-composio:u1"
const startSignIn = (id = "ca_1", extra = {}) =>
  localStorage.setItem(
    PENDING_KEY,
    JSON.stringify([
      {
        slug: "googlesuper",
        id,
        started: Date.now(),
        authorizing: true,
        ...extra,
      },
    ])
  )

// Main as ChatFeed draws it: the setup chat until a message lands.
const [mainHasMessage, setMainHasMessage] = createSignal(false)
const SetupChat = () => {
  markWelcomeOnScreen()
  return <SetupConversation onSkip={() => undefined} />
}
const mount = () =>
  render(() => (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={finished}
        steps={steps}
      />
      <Show when={!mainHasMessage()}>
        <SetupChat />
      </Show>
    </QueryClientProvider>
  ))
const ANSWER = {
  completed: true,
  steps: {
    apps: "completed",
    inbox: "completed",
    "inbox-googlesuper": "completed",
  },
}
/** Long enough for the lazy chunk, the catalog and an answer to land. */
const settle = async () => {
  await vi.dynamicImportSettled()
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
  flush()
}

describe("Google connected after Main's first message replaced the setup chat", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setSteps({ terms: "completed", "chat-consent": "completed" })
    setFinished(false)
    setMainHasMessage(false)
    setTestFlags({ inbox_first_setup: true })
    patch.mutate.mockImplementation(async (body: OnboardingProfilePatch) => {
      if (body.steps) setSteps((prev) => ({ ...prev, ...body.steps }))
      if (body.completed) setFinished(true)
      return {}
    })
    api.list.mockResolvedValue(catalog([]))
    api.complete.mockResolvedValue({
      ok: { status: "active", reused: false, connectedAccountId: "ca_1" },
      err: null,
    })
    flush()
  })
  afterEach(() => {
    cleanup()
    setConversationalOnboarding(null, { teardown: true })
    setTestFlags({})
    flush()
  })

  it("finishes setup when the message beats the catalog refresh", async () => {
    startSignIn()
    // The refresh after verification is still on its way when Main changes.
    const refreshed = Promise.withResolvers<unknown>()
    let verified = false
    api.complete.mockImplementation(async () => {
      verified = true
      return {
        ok: { status: "active", reused: false, connectedAccountId: "ca_1" },
        err: null,
      }
    })
    api.list.mockImplementation(async () =>
      verified ? refreshed.promise : catalog([])
    )
    mount()
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(PENDING_KEY)!)).toEqual([])
    )
    setMainHasMessage(true)
    flush()
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
    expect(patch.mutate).not.toHaveBeenCalled()

    refreshed.resolve(catalog(ACTIVE))
    await waitFor(() => expect(patch.mutate).toHaveBeenCalled())
    await settle()
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith(ANSWER)
  })

  it("still verifies a sign-in under way when the setup chat goes", async () => {
    startSignIn()
    api.complete.mockResolvedValue({ ok: { status: "pending" }, err: null })
    mount()
    await waitFor(() => expect(api.complete).toHaveBeenCalled())
    setMainHasMessage(true)
    flush()
    await settle()
    expect(patch.mutate).not.toHaveBeenCalled()

    api.list.mockResolvedValue(catalog(ACTIVE))
    api.complete.mockResolvedValue({
      ok: { status: "active", reused: false, connectedAccountId: "ca_1" },
      err: null,
    })
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(patch.mutate).toHaveBeenCalled())
    await settle()
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith(ANSWER)
  })

  it("answers an account already left without its setup chat", async () => {
    setMainHasMessage(true)
    api.list.mockResolvedValue(catalog(ACTIVE))
    mount()
    await waitFor(() => expect(patch.mutate).toHaveBeenCalled())
    await settle()
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith(ANSWER)
  })

  it("leaves the answer to the picker while the setup chat is on screen", async () => {
    api.list.mockResolvedValue(catalog(ACTIVE))
    mount()
    await waitFor(() => expect(surfaces.openMainAgent).toHaveBeenCalledTimes(2))
    await settle()
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith(ANSWER)
  })

  // The picker's own rules: neither is the connection setup asks for.
  it.each([
    ["a standalone Gmail connection", catalog([], ACTIVE)],
    [
      "a grant that needs a reconnect",
      catalog([{ id: "ca_1", status: "ACTIVE", needsReconnect: true }]),
    ],
  ])("does not take %s as the answer", async (_name, answer) => {
    setMainHasMessage(true)
    api.list.mockResolvedValue(answer)
    mount()
    await waitFor(() => expect(api.list).toHaveBeenCalled())
    await settle()
    expect(patch.mutate).not.toHaveBeenCalled()
  })

  it("does not take another account while a sign-in is unfinished", async () => {
    startSignIn("ca_new", { authorizing: false })
    setMainHasMessage(true)
    api.list.mockResolvedValue(catalog(ACTIVE))
    mount()
    await waitFor(() => expect(api.list).toHaveBeenCalled())
    await settle()
    expect(patch.mutate).not.toHaveBeenCalled()
  })

  it.each([
    ["the inbox question was skipped", () => setSteps({ inbox: "skipped" })],
    ["setup is over", () => setFinished(true)],
    ["inbox-first setup is off", () => setTestFlags({})],
  ])("reads no connections once %s", async (_name, arrange) => {
    arrange()
    setMainHasMessage(true)
    flush()
    api.list.mockResolvedValue(catalog(ACTIVE))
    mount()
    await settle()
    expect(api.list).not.toHaveBeenCalled()
  })
})
