import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  AgentRosterAgent,
  AgentRosterCard as AgentRosterCardData,
  AgentRosterState,
} from "@/api/agentRosters"
import type { OnboardingProfile } from "@/api/onboardingProfile"
import { AgentRosterCard } from "@/components/chat-message/AgentRosterCard"
import { inConversationalOnboarding } from "@/lib/conversationalOnboarding"
import {
  effectiveOnboardingProfile,
  onboardingLocalRevision,
} from "@/lib/onboardingLocalState"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import {
  noteOnboardingGateSettled,
  setConversationalOnboarding,
  useShellChrome,
} from "./conversationalOnboardingState"
import { agentsStepFor } from "./inboxFirstSteps"
import { resetSetupFollowUps } from "./setupFollowUp"
import { decideOnboardingGate } from "./onboardingGateDecision"

/**
 * DITTO-2985: the exact production state that trapped a staff test account.
 * Setup offered the agent team, Ditto then drafted a second team in an
 * ordinary chat turn, and the person added an agent from (and dismissed)
 * only that chat roster. The backend records setup's `agents` step only for
 * the setup roster, so setup never finished: no sidebar, no account menu,
 * and every route sent back to the chat. The roster card, the controller,
 * the local mirror and the patch hook are real; the server never learns the
 * step (its write fails), as on an older backend.
 */

const auth = vi.hoisted(() => ({ uid: "u-prod" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: auth.uid }) }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ isLoading: () => false, hasAccepted: () => true }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: vi.fn(),
    openMainAgent: vi.fn(),
    openThread: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ registerThreadMetadata: vi.fn() }),
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useOptionalConversationHistory: () => ({ invalidateConversation: vi.fn() }),
}))
vi.mock("@/api/onboardingNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingNotifications")>()),
  postOnboardingNotification: vi.fn(async (kind: string) => ({
    kind,
    messageId: "m1",
    threadId: "main",
    created: true,
  })),
}))
vi.mock("@/lib/toast", () => ({
  toast: Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
}))
const errors = vi.hoisted(() => ({ notifyError: vi.fn() }))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: errors.notifyError,
}))
const writes = vi.hoisted(() => ({
  bodies: [] as unknown[],
}))
vi.mock("@/api/onboardingProfile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingProfile")>()),
  // Every write fails: the answer lives only in this browser's mirror.
  patchOnboardingProfile: vi.fn(async (body: unknown) => {
    writes.bodies.push(body)
    throw new Error("503")
  }),
}))

const roster = vi.hoisted(() => ({ switchTo: "" }))
const ROSTER_ID = "ros_" + "b".repeat(32)
const rosterAgent = (id: string, name: string): AgentRosterAgent => ({
  id,
  name,
  role: `${name} role`,
  description: `${name} description.`,
  why: `Because of ${name}.`,
  welcome: `Hello from ${name}.`,
  avatar: { body: 1, tint: 2, eyewear: 0, headwear: 3, extra: 0 },
})
// The second team, drafted in an ordinary chat turn: `source: chat`.
const chatRoster: AgentRosterCardData = {
  kind: "agent_roster",
  version: 1,
  rosterId: ROSTER_ID,
  title: "Your crew",
  source: "chat",
  agents: [rosterAgent("aaaa1111", "Inbox Triage")],
}
const [rosterState, setRosterState] = createSignal<AgentRosterState>({
  rosterId: ROSTER_ID,
  source: "chat",
  dismissedAt: null,
  revision: 1,
  inSetup: true,
  entries: [{ entryId: "aaaa1111", status: "available" }],
})
vi.mock("@/hooks/useAgentRoster", () => ({
  useAgentRoster: () => ({
    get data() {
      return rosterState()
    },
    get isSuccess() {
      return true
    },
    isError: false,
    refetch: vi.fn(),
  }),
  useAddRosterAgent: () => ({
    mutate: async () => {
      // An in-app account switch while the add is in flight.
      // The account switched to is mid-setup too.
      if (roster.switchTo) {
        auth.uid = roster.switchTo
        setConversationalOnboarding({ uid: roster.switchTo, stage: "chat" })
      }
      const next: AgentRosterState = {
        ...rosterState(),
        entries: [{ entryId: "aaaa1111", status: "added", agentId: "ag1" }],
      }
      setRosterState(next)
      return next
    },
  }),
  useDismissAgentRoster: () => ({
    mutate: async () => {
      const next = { ...rosterState(), dismissedAt: new Date() }
      setRosterState(next)
      return next
    },
  }),
  useAdoptRosterUpdate: () => async () => undefined,
  latestUpdatedCard: () => undefined,
}))

// account_onboarding for that account, as production held it.
const PROD_PROFILE: OnboardingProfile = {
  exists: true,
  role: "",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: {
    terms: "completed",
    "chat-consent": "completed",
    inbox: "skipped",
    messaging: "skipped",
    apps: "skipped",
  },
  startedAt: new Date().toISOString(),
  completedAt: null,
  dismissedAt: null,
  revision: 5,
  credits: null,
}

// Setup still waiting on its first question.
const INBOX_OPEN: OnboardingProfile = {
  ...PROD_PROFILE,
  steps: { terms: "completed", "chat-consent": "completed" },
}

let chrome!: ReturnType<typeof useShellChrome>
const ChromeProbe = () => {
  chrome = useShellChrome()
  return null
}

function mountSetup(server: OnboardingProfile) {
  const uid = auth.uid
  // The gate's view of the record: the server's (which never gains the
  // step), with this browser's answers laid over it.
  const effective = () => {
    onboardingLocalRevision()
    return effectiveOnboardingProfile(uid, server, false)
  }
  noteOnboardingGateSettled(uid, true)
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConversationalOnboardingController
        uid={uid}
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={() => effective().finished}
        steps={() => effective().steps}
      />
      <AgentRosterCard card={chatRoster} />
      <ChromeProbe />
    </QueryClientProvider>
  ))
  flush()
  return effective
}

/** What the gate decides for this record on a reload of a known view. */
const gateOnReload = (
  effective: ReturnType<typeof effectiveOnboardingProfile>
) =>
  decideOnboardingGate({
    tosKnown: true,
    tosAccepted: true,
    profileSettled: true,
    finished: effective.finished,
    conversationCount: 3,
    path: "/files",
    search: "",
    conversational: true,
    inConversationalOnboarding: inConversationalOnboarding({
      everAcceptedTerms: true,
      profile: effective,
      finished: effective.finished,
    }),
  }).kind

describe("setup's agents answer from any roster (DITTO-2985)", () => {
  let n = 0
  beforeEach(() => {
    n += 1
    auth.uid = `u-prod-${n}`
    localStorage.clear()
    resetSetupFollowUps()
    writes.bodies.length = 0
    errors.notifyError.mockReset()
    roster.switchTo = ""
    setRosterState({
      rosterId: ROSTER_ID,
      source: "chat",
      dismissedAt: null,
      revision: 1,
      inSetup: true,
      entries: [{ entryId: "aaaa1111", status: "available" }],
    })
    setTestFlags({ inbox_first_setup: true, suggest_agents: true })
    flush()
  })
  afterEach(() => {
    cleanup()
    setConversationalOnboarding(null, { teardown: true })
    setTestFlags({})
    flush()
  })

  it("is out of setup once the inbox is answered, with no answer on any roster", async () => {
    // The production record: agents was the one step without an answer.
    const effective = mountSetup(PROD_PROFILE)
    await waitFor(() => expect(chrome.shows("settings")).toBe(true))
    expect(chrome.shows("workspace")).toBe(true)
    expect(effective().steps.agents).toBeUndefined()
    // The write was attempted (and failed); the mirror carried it.
    expect(writes.bodies).toContainEqual({ completed: true })
    expect(effective().finished).toBe(true)
    expect(gateOnReload(effective())).toBe("stay")
  })

  it("an agent added from the chat roster during setup records the answer, though the write fails", async () => {
    const reported = Promise.withResolvers<void>()
    errors.notifyError.mockImplementation(() => reported.resolve())
    const effective = mountSetup(INBOX_OPEN)
    expect(chrome.shows("settings")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Add Inbox Triage" }))
    await waitFor(() => expect(effective().steps.agents).toBe("completed"))
    expect(writes.bodies).toContainEqual({ steps: { agents: "completed" } })
    // The refused agents write says so, with a retry, so the server (and
    // with it other devices and reminders) can still get the answer.
    await reported.promise
    expect(errors.notifyError.mock.calls[0]![2]).toMatchObject({
      operation: "Couldn't save your answer",
      onRetry: expect.any(Function),
    })
    // The inbox question, not the roster, is what ends setup.
    expect(effective().finished).toBe(false)
    expect(gateOnReload(effective())).toBe("conversational")
  })

  it("an add that lands after a switch to another account in setup records nothing for it", async () => {
    mountSetup(INBOX_OPEN)
    roster.switchTo = `${auth.uid}-other`
    fireEvent.click(screen.getByRole("button", { name: "Add Inbox Triage" }))
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("agent-roster-entry")[0]!
          .getAttribute("data-entry-status")
      ).toBe("added")
    )
    expect(writes.bodies).not.toContainEqual({
      steps: { agents: "completed" },
    })
  })

  it("Not now on the chat roster records the answer the same way", async () => {
    const effective = mountSetup(INBOX_OPEN)
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() => expect(effective().steps.agents).toBe("skipped"))
    expect(writes.bodies).toContainEqual({ steps: { agents: "skipped" } })
  })
})

describe("agentsStepFor", () => {
  it("completes on an add, skips on Not now, never undoes an add", () => {
    expect(agentsStepFor(undefined, "added")).toBe("completed")
    expect(agentsStepFor(undefined, "dismissed")).toBe("skipped")
    expect(agentsStepFor("skipped", "added")).toBe("completed")
    expect(agentsStepFor("completed", "dismissed")).toBeNull()
    expect(agentsStepFor("completed", "added")).toBeNull()
    expect(agentsStepFor("skipped", "dismissed")).toBeNull()
  })
})
