import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OnboardingProfile } from "@/api/onboardingProfile"
import {
  mainSurface,
  requestSettings,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  inConversationalOnboarding,
  setupStale,
} from "@/lib/conversationalOnboarding"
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
import { decideOnboardingGate } from "./onboardingGateDecision"
import { SetupEscapeButton } from "./SetupEscapeButton"

/**
 * DITTO-2985: while setup holds back the sidebar and the account menu, the
 * header always offers Skip setup, and it works however broken the setup
 * record is. A setup left open for a day lets go on its own. A normal setup
 * in progress still holds the chrome back and keeps every view in the chat.
 */

const [mockUid, setMockUid] = createSignal("u-esc-0")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mockUid() }) }),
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
  }),
}))
vi.mock("@/lib/toast", () => ({
  toast: Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
}))
const errors = vi.hoisted(() => ({ notifyError: vi.fn() }))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: errors.notifyError,
}))
const writes = vi.hoisted(() => ({ bodies: [] as unknown[] }))
vi.mock("@/api/onboardingNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingNotifications")>()),
  postOnboardingNotification: vi.fn(async (kind: string) => ({
    kind,
    messageId: "m1",
    threadId: "main",
    created: true,
  })),
}))
vi.mock("@/api/onboardingProfile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingProfile")>()),
  // The dismissal's write fails.
  patchOnboardingProfile: vi.fn(async (body: unknown) => {
    writes.bodies.push(body)
    throw new Error("503")
  }),
}))

const inSetup = (
  steps: OnboardingProfile["steps"],
  startedAt = new Date().toISOString()
): OnboardingProfile => ({
  exists: true,
  role: "",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: { terms: "completed", "chat-consent": "completed", ...steps },
  startedAt,
  completedAt: null,
  dismissedAt: null,
  revision: 3,
  credits: null,
})

let chrome!: ReturnType<typeof useShellChrome>
const ChromeProbe = () => {
  chrome = useShellChrome()
  return null
}

const client = () =>
  new QueryClient({ defaultOptions: { mutations: { retry: false } } })

/** The shell's header and the controller, as OnboardingGate mounts it. */
function mountSetup(server: OnboardingProfile, unavailable = false) {
  const uid = mockUid()
  const effective = () => {
    onboardingLocalRevision()
    return effectiveOnboardingProfile(uid, server, unavailable)
  }
  noteOnboardingGateSettled(uid, true)
  render(() => (
    <QueryClientProvider client={client()}>
      <ConversationalOnboardingController
        uid={uid}
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={() => effective().finished}
        steps={() => effective().steps}
      />
      <SetupEscapeButton />
      <ChromeProbe />
    </QueryClientProvider>
  ))
  flush()
  return effective
}

/** The gate's decision for a record on a load of `path`. */
const gate = (
  effective: ReturnType<typeof effectiveOnboardingProfile>,
  path: string,
  now = Date.now()
) =>
  decideOnboardingGate({
    tosKnown: true,
    tosAccepted: true,
    profileSettled: true,
    finished: effective.finished,
    conversationCount: 2,
    path,
    search: "",
    conversational: true,
    inConversationalOnboarding: inConversationalOnboarding({
      everAcceptedTerms: true,
      profile: effective,
      finished: effective.finished,
      stale: setupStale({
        startedAt: effective.startedAt,
        termsAcceptedAt: null,
        now,
      }),
    }),
  }).kind

const skipButton = () => screen.queryByRole("button", { name: "Skip setup" })

let n = 0
beforeEach(() => {
  n += 1
  setMockUid(`u-esc-${n}`)
  localStorage.clear()
  writes.bodies.length = 0
  errors.notifyError.mockReset()
  setTestFlags({ inbox_first_setup: true, suggest_agents: true })
  flush()
})
afterEach(() => {
  cleanup()
  setConversationalOnboarding(null, { teardown: true })
  setMainSurface("chat")
  setTestFlags({})
  flush()
})

describe("a setup in progress (intended behaviour kept)", () => {
  it("still hides the chrome and keeps every view in the chat", () => {
    const effective = mountSetup(inSetup({}))
    expect(chrome.shows("sidebar")).toBe(false)
    expect(chrome.shows("settings")).toBe(false)
    for (const path of ["/", "/files", "/chat/abc"])
      expect(gate(effective(), path)).toBe("conversational")
    // An invite keeps its place, as before.
    expect(gate(effective(), "/companies/join/t")).toBe("stay")
  })
})

describe("the header's Skip setup (DITTO-2985)", () => {
  it("shows while setup holds back the chrome, and is a real button", () => {
    mountSetup(inSetup({}))
    const button = skipButton()
    expect(button).not.toBeNull()
    expect(button!.tagName).toBe("BUTTON")
    expect(button).toHaveAttribute("type", "button")
  })

  it("hides while Billing Settings is open during setup and returns when Settings closes", () => {
    setMainSurface("new-chat")
    mountSetup(inSetup({}))
    expect(skipButton()).not.toBeNull()

    requestSettings("usage")
    flush()
    expect(mainSurface()).toBe("settings")
    expect(skipButton()).toBeNull()

    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("new-chat")
    expect(skipButton()).not.toBeNull()
  })

  it("reveals the sidebar and account menu at once, though the write fails", async () => {
    const reported = Promise.withResolvers<void>()
    errors.notifyError.mockImplementation(() => reported.resolve())
    const effective = mountSetup(
      inSetup({ inbox: "skipped", messaging: "skipped", apps: "skipped" })
    )
    fireEvent.click(skipButton()!)
    flush()
    expect(chrome.shows("sidebar")).toBe(true)
    expect(chrome.shows("navigation")).toBe(true)
    expect(chrome.shows("settings")).toBe(true)
    expect(skipButton()).toBeNull()
    // The chrome did not wait for it: the write goes out, and fails, after,
    // and the refused write says so, with a retry.
    await reported.promise
    expect(writes.bodies).toContainEqual({ dismissed: true })
    expect(errors.notifyError.mock.calls[0]![2]).toMatchObject({
      operation: "Couldn't skip setup",
      onRetry: expect.any(Function),
    })
    // This browser's mirror keeps the dismissal: no redirect on a reload.
    expect(effective().finished).toBe(true)
    expect(gate(effective(), "/files")).toBe("stay")
  })

  it("works when the setup record cannot be read at all", () => {
    const effective = mountSetup(inSetup({}), true)
    fireEvent.click(skipButton()!)
    flush()
    expect(chrome.shows("sidebar")).toBe(true)
    expect(effective().finished).toBe(true)
  })

  it("works before the gate has decided, when only the stage hint holds the chrome", () => {
    const uid = mockUid()
    // A reload mid-setup whose record never settles: the gate decides
    // nothing and only this browser's hint is holding the chrome back.
    localStorage.setItem(`ditto:onboarding-stage:${uid}`, "chat")
    noteOnboardingGateSettled("someone-else", false)
    render(() => (
      <QueryClientProvider client={client()}>
        <SetupEscapeButton />
        <ChromeProbe />
      </QueryClientProvider>
    ))
    flush()
    expect(chrome.shows("sidebar")).toBe(false)
    fireEvent.click(skipButton()!)
    flush()
    expect(chrome.shows("sidebar")).toBe(true)
    expect(chrome.shows("settings")).toBe(true)
    expect(localStorage.getItem(`ditto:onboarding-stage:${uid}`)).toBeNull()
  })

  it("is not offered at consent (card or hint), nor after setup", () => {
    const uid = mockUid()
    // A reload before the gate decides, with only a `consent` hint: skipping
    // setup there would skip consent.
    localStorage.setItem(`ditto:onboarding-stage:${uid}`, "consent")
    noteOnboardingGateSettled("someone-else", false)
    render(() => (
      <QueryClientProvider client={client()}>
        <SetupEscapeButton />
        <ChromeProbe />
      </QueryClientProvider>
    ))
    flush()
    expect(chrome.shows("sidebar")).toBe(false)
    expect(skipButton()).toBeNull()
    noteOnboardingGateSettled(uid, true)
    setConversationalOnboarding({ uid, stage: "consent" })
    flush()
    expect(skipButton()).toBeNull()
    setConversationalOnboarding({ uid, stage: "chat" })
    flush()
    expect(skipButton()).not.toBeNull()
    setConversationalOnboarding(null)
    flush()
    expect(skipButton()).toBeNull()
  })

  it("belongs to the account that pressed it, across an in-app switch", () => {
    const first = mockUid()
    render(() => (
      <QueryClientProvider client={client()}>
        <SetupEscapeButton />
        <ChromeProbe />
      </QueryClientProvider>
    ))
    noteOnboardingGateSettled(first, true)
    setConversationalOnboarding({ uid: first, stage: "chat" })
    flush()
    fireEvent.click(skipButton()!)
    flush()
    expect(chrome.shows("sidebar")).toBe(true)
    // Another account mid-setup keeps its own setup.
    const second = `${first}-b`
    setMockUid(second)
    noteOnboardingGateSettled(second, true)
    setConversationalOnboarding({ uid: second, stage: "chat" })
    flush()
    expect(chrome.shows("sidebar")).toBe(false)
    expect(skipButton()).not.toBeNull()
    // Back to the first: still out of setup, even if a stale read of its
    // record puts it back.
    setMockUid(first)
    setConversationalOnboarding({ uid: first, stage: "chat" })
    flush()
    expect(chrome.shows("sidebar")).toBe(true)
    expect(skipButton()).toBeNull()
  })
})

describe("the staleness bound (DITTO-2985)", () => {
  it("a setup started over a day ago stops redirecting and hiding chrome", () => {
    const dayAndAHourAgo = new Date(Date.now() - 25 * 3600_000).toISOString()
    const effective = effectiveOnboardingProfile(
      "u-stale",
      inSetup(
        { inbox: "skipped", messaging: "skipped", apps: "skipped" },
        dayAndAHourAgo
      ),
      false
    )
    expect(effective.finished).toBe(false)
    // Known views keep their place; home simply stays (no chat setup), so
    // the gate settles the account outside the flow and its chrome shows.
    expect(gate(effective, "/files")).toBe("stay")
    expect(gate(effective, "/")).toBe("stay")
  })

  it("a setup started an hour ago is still held", () => {
    const anHourAgo = new Date(Date.now() - 3600_000).toISOString()
    const effective = effectiveOnboardingProfile(
      "u-fresh",
      inSetup({}, anHourAgo),
      false
    )
    expect(gate(effective, "/files")).toBe("conversational")
  })
})
