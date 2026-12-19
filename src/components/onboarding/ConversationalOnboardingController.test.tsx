import { render } from "@solidjs/testing-library"
import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ENCRYPTION_OFFER } from "@/api/onboardingNotifications"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import {
  mainSurface,
  requestSettings,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { forgetLanding, readLanding, rememberLanding } from "@/lib/landingNote"
import { notePromptSent } from "@/lib/promptSent"
import { finishProviderKeysReveal, openProviderKeys } from "@/lib/providerKeys"
import { setupAside } from "@/lib/setupAside"
import { setTestFlags } from "@/test/featureFlags"
import { DittoHTTPError } from "@/types/errors"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import {
  claimSetupSteps,
  clearSetupSteps,
  markWelcomeOnScreen,
  publishSetupSteps,
  useSetupSteps,
} from "./conversationalOnboardingState"
import { resetSetupFollowUps } from "./setupFollowUp"

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() })
)
vi.mock("@/lib/toast", () => ({ toast }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ isLoading: () => false, hasAccepted: () => true }),
}))
const patch = vi.hoisted(() => ({
  mutate: vi.fn(async (_body: unknown) => ({})),
}))
const sendLanding = vi.hoisted(() =>
  vi.fn(async (_body: unknown, _uid?: string) => ({}))
)
vi.mock("@/api/onboardingProfile", async (original) => ({
  ...(await original<typeof import("@/api/onboardingProfile")>()),
  patchOnboardingProfile: sendLanding,
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => patch,
}))
// The setup chat (its keys card, its inbox-first steps) ships behind
// inbox_first_setup.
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
const notifMocks = vi.hoisted(() => ({
  post: vi.fn(async (kind: string) => ({
    kind,
    messageId: "m1",
    threadId: "main",
    created: true,
  })),
  invalidateConversation: vi.fn(),
}))
vi.mock("@/api/onboardingNotifications", async (original) => ({
  ...(await original<typeof import("@/api/onboardingNotifications")>()),
  postOnboardingNotification: notifMocks.post,
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useOptionalConversationHistory: () => ({
    invalidateConversation: notifMocks.invalidateConversation,
  }),
}))

// The inbox apps the catalog says are connected (useConnectedInboxApps reads
// the shared Composio catalog, which needs a query client).
const [connectedInbox, setConnectedInbox] = createSignal<string[]>([])
vi.mock("./inboxConnectedAnswer", async (original) => ({
  ...(await original<typeof import("./inboxConnectedAnswer")>()),
  useConnectedInboxApps: (enabled: () => boolean) => () =>
    enabled() ? connectedInbox() : [],
}))

type Steps = Readonly<Record<string, OnboardingStepResolution>>

describe("ConversationalOnboardingController in the setup chat (DITTO-2778)", () => {
  const [steps, setSteps] = createSignal<Steps>({ terms: "completed" })
  // The setup chat itself, as HomeSurface marks it while it is on screen.
  const SetupChat = () => {
    markWelcomeOnScreen()
    return null
  }
  const mount = (options: { chatOnScreen?: boolean } = {}) =>
    render(() => (
      <>
        <ConversationalOnboardingController
          uid="u1"
          mode="onboarding"
          termsAccepted={() => true}
          setupFinished={() => false}
          steps={steps}
        />
        {options.chatOnScreen === false ? null : <SetupChat />}
      </>
    ))
  beforeEach(() => {
    toast.mockClear()
    setSteps({ terms: "completed" })
    setTestFlags({ inbox_first_setup: true })
    flush()
  })
  afterEach(() => {
    setTestFlags({})
    setMainSurface("chat")
    finishProviderKeysReveal()
    flush()
  })

  it("gives every held request the notice while the setup chat is off", () => {
    // As before the setup chat: no keys card to answer with.
    setTestFlags({})
    const view = mount()
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("answers a held request for the provider keys with the chat's own card", () => {
    const view = mount()
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()?.kind).toBe("provider-keys")
    expect(toast).not.toHaveBeenCalled()
    // Asked again: the same card, brought back into view.
    const first = setupAside()!.request
    openProviderKeys("cursor")
    flush()
    expect(setupAside()!.request).toBeGreaterThan(first)
    expect(setupAside()?.provider).toBe("cursor")
    // Anything else is told when Settings opens.
    requestSettings("apps")
    flush()
    expect(toast).toHaveBeenCalledOnce()
    // Setup's end (here, the controller leaving) puts the card away.
    view.unmount()
    flush()
    expect(setupAside()).toBeNull()
  })

  it("gives the notice when the setup chat is not on screen", () => {
    const view = mount({ chatOnScreen: false })
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("gives the notice, not a card nobody would see, before consent", () => {
    // The chat is on screen, asking for consent: no keys card there yet.
    const view = render(() => (
      <>
        <ConversationalOnboardingController
          uid="u1"
          mode="onboarding"
          termsAccepted={() => false}
          setupFinished={() => false}
          steps={steps}
        />
        <SetupChat />
      </>
    ))
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("opens Billing and setup-recovery provider keys after consent, even with the setup chat off", () => {
    setTestFlags({})
    setMainSurface("new-chat")
    const view = mount()
    flush()

    requestSettings("usage")
    flush()
    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("usage")
    expect(toast).not.toHaveBeenCalled()

    setMainSurface("new-chat")
    flush()
    openProviderKeys(undefined, { allowDuringSetup: true })
    flush()
    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("models")
    expect(toast).not.toHaveBeenCalled()

    view.unmount()
    flush()
  })

  it("keeps Billing held with a notice before consent", () => {
    setMainSurface("new-chat")
    const view = render(() => (
      <>
        <ConversationalOnboardingController
          uid="u1"
          mode="onboarding"
          termsAccepted={() => false}
          setupFinished={() => false}
          steps={steps}
        />
        <SetupChat />
      </>
    ))
    flush()
    requestSettings("usage")
    flush()
    expect(mainSurface()).toBe("new-chat")
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("never lets an older controller publish over or clear a newer one's record", () => {
    let read!: () => Steps
    const dispose = createRoot((dispose) => {
      read = useSetupSteps()
      return dispose
    })
    // An account switch: the older controller's claim predates this one's,
    // and its late publish and cleanup land in the same flush.
    const older = claimSetupSteps()
    const view = mount()
    flush()
    expect(read()).toEqual({ terms: "completed" })
    publishSetupSteps(older, {
      uid: "u1",
      steps: { terms: "completed", apps: "completed" },
    })
    clearSetupSteps(older)
    flush()
    expect(read()).toEqual({ terms: "completed" })
    view.unmount()
    flush()
    expect(read()).toEqual({})
    dispose()
  })

  it("publishes the setup record the chat's steps read", () => {
    let read!: () => Steps
    const dispose = createRoot((dispose) => {
      read = useSetupSteps()
      return dispose
    })
    const view = mount()
    flush()
    expect(read()).toEqual({ terms: "completed" })
    setSteps({ terms: "completed", apps: "skipped" })
    flush()
    expect(read()).toEqual({ terms: "completed", apps: "skipped" })
    view.unmount()
    flush()
    expect(read()).toEqual({})
    dispose()
  })
})

describe("ConversationalOnboardingController finishing setup", () => {
  const [steps, setSteps] = createSignal<Steps>({ terms: "completed" })
  const mount = () =>
    render(() => (
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={() => false}
        steps={steps}
      />
    ))
  const finished = () =>
    patch.mutate.mock.calls.filter(
      ([body]) => (body as { completed?: boolean }).completed === true
    ).length
  beforeEach(() => {
    patch.mutate.mockClear()
    notifMocks.post.mockClear()
    notifMocks.invalidateConversation.mockClear()
    notifMocks.post.mockImplementation(async (kind: string) => ({
      kind,
      messageId: "m1",
      threadId: "main",
      created: true,
    }))
    resetSetupFollowUps()
    setSteps({ terms: "completed" })
    setConnectedInbox([])
    flush()
  })
  afterEach(() => {
    setTestFlags({})
    flush()
  })

  it("finishes on the first message sent without inbox-first setup", () => {
    setTestFlags({})
    const view = mount()
    flush()
    notePromptSent()
    expect(finished()).toBe(1)
    view.unmount()
  })

  it("stays open through messages until inbox-first setup's answers are in (DITTO-2777)", () => {
    setTestFlags({ inbox_first_setup: true })
    const view = mount()
    flush()
    // The onboarding guide needs more than one turn.
    notePromptSent()
    notePromptSent()
    expect(finished()).toBe(0)
    // No to Gmail/Calendar, then the chat apps, then optional encryption.
    setSteps({ terms: "completed", inbox: "skipped" })
    flush()
    setSteps({ terms: "completed", inbox: "skipped", messaging: "skipped" })
    flush()
    expect(finished()).toBe(0)
    setSteps({
      terms: "completed",
      inbox: "skipped",
      messaging: "skipped",
      encryption: "skipped",
    })
    flush()
    expect(finished()).toBe(1)
    // Once per mount, whatever changes after.
    setSteps({
      terms: "completed",
      inbox: "skipped",
      messaging: "completed",
      encryption: "completed",
    })
    flush()
    expect(finished()).toBe(1)
    view.unmount()
  })

  it("needs no chat apps answer after a Gmail/Calendar connection and finishes on encryption", () => {
    setTestFlags({ inbox_first_setup: true })
    const view = mount()
    flush()
    setSteps({ terms: "completed", inbox: "completed" })
    flush()
    expect(finished()).toBe(0)
    setSteps({ terms: "completed", inbox: "completed", encryption: "skipped" })
    flush()
    expect(finished()).toBe(1)
    view.unmount()
  })

  it("never finishes inbox-first setup before consent is on record", () => {
    setTestFlags({ inbox_first_setup: true })
    const view = render(() => (
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={() => false}
        setupFinished={() => false}
        steps={steps}
      />
    ))
    flush()
    setSteps({ terms: "completed", inbox: "completed", encryption: "skipped" })
    flush()
    expect(finished()).toBe(0)
    view.unmount()
  })

  it("still finishes legacy accounts already mid-setup when agents is resolved", () => {
    setTestFlags({ inbox_first_setup: true })
    const view = mount()
    flush()
    setSteps({ terms: "completed", inbox: "completed", agents: "completed" })
    flush()
    expect(finished()).toBe(1)
    view.unmount()
  })

  it("delivers encryption offer (and settles if unavailable) for legacy accounts resuming mid-setup without encryption or agents", async () => {
    setTestFlags({ inbox_first_setup: true })
    const posted = Promise.withResolvers<string>()
    const completed = Promise.withResolvers<void>()
    notifMocks.post.mockImplementationOnce(async (kind: string) => {
      posted.resolve(kind)
      throw new DittoHTTPError(404, "not found")
    })
    patch.mutate.mockImplementation(async (body) => {
      const patchBody = body as { steps?: Steps; completed?: boolean }
      if (patchBody.steps) {
        setSteps((prev) => ({ ...prev, ...patchBody.steps }))
      }
      if (patchBody.completed) completed.resolve()
      return {}
    })
    setSteps({ terms: "completed", inbox: "completed" })
    const view = mount()
    flush()
    expect(await posted.promise).toBe(ENCRYPTION_OFFER)
    await completed.promise
    expect(finished()).toBe(1)
    expect(patch.mutate).toHaveBeenCalledWith({
      steps: { encryption: "skipped" },
    })
    view.unmount()
  })

  it("settles optional encryption as skipped on a non-404 delivery failure so setup never stalls", async () => {
    setTestFlags({ inbox_first_setup: true })
    const posted = Promise.withResolvers<string>()
    const completed = Promise.withResolvers<void>()
    notifMocks.post.mockImplementationOnce(async (kind: string) => {
      posted.resolve(kind)
      throw new DittoHTTPError(503, "service unavailable")
    })
    patch.mutate.mockImplementation(async (body) => {
      const patchBody = body as { steps?: Steps; completed?: boolean }
      if (patchBody.steps) {
        setSteps((prev) => ({ ...prev, ...patchBody.steps }))
      }
      if (patchBody.completed) completed.resolve()
      return {}
    })
    setSteps({ terms: "completed", inbox: "completed" })
    const view = mount()
    flush()
    expect(await posted.promise).toBe(ENCRYPTION_OFFER)
    await completed.promise
    expect(finished()).toBe(1)
    expect(patch.mutate).toHaveBeenCalledWith({
      steps: { encryption: "skipped" },
    })
    view.unmount()
  })
})

describe("a Gmail or Calendar connection that lands after the setup chat has gone", () => {
  const [steps, setSteps] = createSignal<Steps>({})
  const mount = (options: { finished?: boolean } = {}) =>
    render(() => (
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={() => options.finished === true}
        steps={steps}
      />
    ))
  const stepWrites = () =>
    patch.mutate.mock.calls
      .map(([body]) => (body as { steps?: Steps }).steps)
      .filter(Boolean)
  beforeEach(() => {
    patch.mutate.mockReset()
    patch.mutate.mockImplementation(async (body) => {
      const patchBody = body as { steps?: Steps }
      if (patchBody.steps) setSteps((prev) => ({ ...prev, ...patchBody.steps }))
      return {}
    })
    notifMocks.post.mockClear()
    notifMocks.invalidateConversation.mockClear()
    notifMocks.post.mockImplementation(async (kind: string) => ({
      kind,
      messageId: "m1",
      threadId: "main",
      created: true,
    }))
    resetSetupFollowUps()
    setSteps({ terms: "completed", "chat-consent": "completed" })
    setConnectedInbox([])
    setTestFlags({ inbox_first_setup: true })
    flush()
  })
  afterEach(() => {
    setTestFlags({})
    flush()
  })

  // Prod, 2026-11-28: Gmail connected in the setup chat, the backend's
  // "Connected Gmail" turn replaced the chat before its card saw it, and
  // `inbox` was never recorded, so no encryption offer ever came.
  it("records the inbox answer and asks for the encryption offer once", async () => {
    const posted = Promise.withResolvers<void>()
    notifMocks.post.mockImplementationOnce(async (kind: string) => {
      posted.resolve()
      return { kind, messageId: "m1", threadId: "main", created: true }
    })
    const view = mount()
    flush()
    expect(stepWrites()).toEqual([])
    setConnectedInbox(["gmail"])
    flush()
    await posted.promise
    // Let answerSetupStep finish with the delivery it was handed.
    await Promise.resolve()
    expect(notifMocks.post).toHaveBeenCalledOnce()
    expect(stepWrites()[0]).toEqual({
      apps: "completed",
      inbox: "completed",
      "inbox-gmail": "completed",
    })
    expect(notifMocks.post).toHaveBeenCalledWith(ENCRYPTION_OFFER)
    expect(notifMocks.invalidateConversation).toHaveBeenCalledWith("main")
    // The catalog refreshing again asks for nothing more.
    setConnectedInbox(["gmail", "googlecalendar"])
    flush()
    await Promise.resolve()
    expect(notifMocks.post).toHaveBeenCalledOnce()
    expect(
      stepWrites().filter((written) => written && "inbox" in written)
    ).toHaveLength(1)
    view.unmount()
  })

  it("leaves an answered inbox question alone", async () => {
    setSteps({ terms: "completed", inbox: "skipped" })
    setConnectedInbox(["gmail"])
    const view = mount()
    flush()
    await Promise.resolve()
    expect(stepWrites().some((written) => written && "inbox" in written)).toBe(
      false
    )
    view.unmount()
  })

  it("does nothing once setup is over or without inbox-first setup", async () => {
    setConnectedInbox(["gmail"])
    const over = mount({ finished: true })
    flush()
    over.unmount()
    setTestFlags({})
    flush()
    const off = mount()
    flush()
    await Promise.resolve()
    expect(stepWrites()).toEqual([])
    expect(notifMocks.post).not.toHaveBeenCalled()
    off.unmount()
  })
})

describe("the landing context a website sign-up brings (DITTO-3132)", () => {
  const [agreed, setAgreed] = createSignal(false)
  const mount = () => {
    const view = render(() => (
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={agreed}
        setupFinished={() => false}
        steps={() => ({})}
      />
    ))
    flush()
    return view
  }
  beforeEach(() => {
    localStorage.clear()
    sendLanding.mockReset()
    sendLanding.mockResolvedValue({})
    setAgreed(false)
    flush()
  })

  it("keeps first touch across small backward clock corrections", () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    try {
      rememberLanding("u1", { utm_campaign: "first" })
      clock.mockReturnValue(now - 30_000)
      rememberLanding("u1", { utm_campaign: "second" })
      expect(readLanding("u1")?.utm_campaign).toBe("first")
      clock.mockReturnValue(now - 61_000)
      expect(readLanding("u1")).toBeNull()
    } finally {
      clock.mockRestore()
      forgetLanding("u1")
    }
  })

  it.each(["xad-16k-s2", "xad-16k-s5"])(
    "preserves the first %s touch until consent even with storage blocked",
    async (creative) => {
      const deny = () => {
        throw new Error("blocked")
      }
      const get = vi
        .spyOn(Storage.prototype, "getItem")
        .mockImplementation(deny)
      const set = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(deny)
      try {
        const tags = {
          utm_campaign: "dec26_crew",
          utm_source: "x",
          utm_medium: "paid_social",
          utm_content: creative,
        }
        rememberLanding("u1", { ...tags, twclid: "ignored" })
        rememberLanding("u1", { landing: "home" })
        rememberLanding("u1", { ...tags, utm_content: "other" })
        expect(readLanding("u2")).toBeNull()
        const view = mount()
        expect(sendLanding).not.toHaveBeenCalled()
        setAgreed(true)
        flush()
        expect(sendLanding).toHaveBeenCalledExactlyOnceWith(
          { acquisition: tags },
          "u1"
        )
        await vi.waitFor(() => expect(readLanding("u1")).toBeNull())
        view.unmount()
      } finally {
        set.mockRestore()
        get.mockRestore()
      }
    }
  )

  it("is sent once, after consent, for its own account", async () => {
    rememberLanding("u1", { landing: "home", referrer: "heyditto.ai" })
    const view = mount()
    expect(sendLanding).not.toHaveBeenCalled()
    setAgreed(true)
    flush()
    expect(sendLanding).toHaveBeenCalledExactlyOnceWith(
      { acquisition: { landing: "home", referrer: "heyditto.ai" } },
      "u1"
    )
    await vi.waitFor(() => expect(readLanding("u1")).toBeNull())
    view.unmount()
  })

  it("is kept for the next visit when the send fails", async () => {
    sendLanding.mockRejectedValueOnce(new Error("offline"))
    rememberLanding("u1", { landing: "home" })
    setAgreed(true)
    flush()
    mount().unmount()
    await Promise.resolve()
    expect(readLanding("u1")).toEqual({ landing: "home" })
    const view = mount()
    expect(sendLanding).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => expect(readLanding("u1")).toBeNull())
    view.unmount()
  })

  it("retries a failed send while setup is open, and stops with it", async () => {
    vi.useFakeTimers()
    try {
      sendLanding.mockRejectedValue(new Error("offline"))
      rememberLanding("u1", { landing: "home" })
      setAgreed(true)
      flush()
      const view = mount()
      expect(sendLanding).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(sendLanding).toHaveBeenCalledTimes(2)
      view.unmount()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(sendLanding).toHaveBeenCalledTimes(2)
      expect(readLanding("u1")).toEqual({ landing: "home" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("never sends another account's landing", () => {
    rememberLanding("u2", { landing: "home" })
    setAgreed(true)
    flush()
    const view = mount()
    expect(sendLanding).not.toHaveBeenCalled()
    view.unmount()
  })
})
