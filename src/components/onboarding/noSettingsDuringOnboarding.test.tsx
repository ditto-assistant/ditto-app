import { cleanup, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import {
  mainSurface,
  requestSettings,
  returnFromSettings,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  finishProviderKeysReveal,
  openProviderKeys,
  providerKeysRevealPending,
} from "@/lib/providerKeys"
import {
  answerHeldSettingsRequests,
  setSettingsHeld,
  settingsHeld,
  settingsHeldForConsent,
} from "@/lib/settingsHold"
import { setTestFlags } from "@/test/featureFlags"
import { setConversationalOnboarding } from "./conversationalOnboardingState"

// DITTO-2778: during conversational onboarding nothing opens Settings.
// The simulator walk (scripts/tests/simulator-onboarding-no-settings.ts)
// covers the surfaces end to end; these pin the two mechanisms. Connecting a
// chat app inside the setup chat is ChatAppSetupProvider.test.tsx.

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: () => null,
  HistoryReach: () => null,
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({ isPending: true, isPlaceholderData: true }),
}))
vi.mock("@/api/brandedConnectors", () => ({
  useBrandedConnectors: () => ({ isPending: true }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "onboarding-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "new-account" }) }),
}))

beforeEach(() => {
  setTestFlags({})
})
afterEach(() => {
  cleanup()
  setConversationalOnboarding(null)
  setSettingsHeld(false)
  setMainSurface("chat")
  finishProviderKeysReveal()
  flush()
  setTestFlags({})
})

describe("Settings during conversational onboarding", () => {
  it("is held exactly while an account is in the flow", () => {
    setConversationalOnboarding({ uid: "new-account", stage: "consent" })
    flush()
    expect(settingsHeld()).toBe(true)
    expect(settingsHeldForConsent()).toBe(true)
    setConversationalOnboarding({ uid: "new-account", stage: "agents" })
    flush()
    expect(settingsHeld()).toBe(true)
    expect(settingsHeldForConsent()).toBe(false)
    setConversationalOnboarding(null)
    flush()
    expect(settingsHeld()).toBe(false)
    expect(settingsHeldForConsent()).toBe(false)
    // A re-acceptance is not setup: it keeps all of its chrome, Settings too.
    setConversationalOnboarding({ uid: "new-account", reconsent: true })
    flush()
    expect(settingsHeld()).toBe(false)
    expect(settingsHeldForConsent()).toBe(false)
  })

  it("still opens Friends and Archive while held: they are not Settings", () => {
    setMainSurface("chat")
    setSettingsHeld(true)
    flush()
    requestSettings("friends")
    flush()
    expect(mainSurface()).toBe("friends")
    requestSettings("archived")
    flush()
    expect(mainSurface()).toBe("archived")
    setMainSurface("chat")
    flush()
  })

  it("cannot be opened while held, by any caller", () => {
    setMainSurface("chat")
    flush()
    setSettingsHeld(true)
    flush()
    requestSettings("apps")
    flush()
    expect(mainSurface()).toBe("chat")
    // Control: the same call opens Settings once the hold is released.
    setSettingsHeld(false)
    flush()
    requestSettings("apps")
    flush()
    expect(mainSurface()).toBe("settings")
    setMainSurface("chat")
    flush()
  })

  it("tells whoever asked, instead of doing nothing, while held", () => {
    const asked: (string | undefined)[] = []
    const stop = answerHeldSettingsRequests((tab) => asked.push(tab))
    try {
      setSettingsHeld(true)
      flush()
      requestSettings("models")
      expect(asked).toEqual(["models"])
      // Released: no notice, Settings simply opens.
      setSettingsHeld(false)
      flush()
      requestSettings("models")
      flush()
      expect(asked).toEqual(["models"])
      expect(mainSurface()).toBe("settings")
    } finally {
      stop()
      setMainSurface("chat")
      flush()
    }
  })

  it("opens Billing and setup-recovery Settings after consent without losing setup, and returns cleanly", () => {
    const asked: (string | undefined)[] = []
    const stop = answerHeldSettingsRequests((tab) => asked.push(tab))
    try {
      setMainSurface("new-chat")
      setConversationalOnboarding({ uid: "new-account", stage: "chat" })
      flush()

      // Explicit Billing ("usage") opens Settings › Billing during setup.
      requestSettings("usage")
      flush()
      expect(mainSurface()).toBe("settings")
      expect(settingsSurfaceTab()).toBe("usage")
      expect(asked).toEqual([])
      expect(settingsHeld()).toBe(true)

      // While already inside Settings, switching tabs (e.g. Receipts / Models) works.
      requestSettings("receipts")
      flush()
      expect(mainSurface()).toBe("settings")
      expect(settingsSurfaceTab()).toBe("receipts")
      expect(asked).toEqual([])

      // Returning goes straight back to the setup chat with setup still held.
      returnFromSettings()
      flush()
      expect(mainSurface()).toBe("new-chat")
      expect(settingsHeld()).toBe(true)

      // Returning after visiting Billing or Models must not let a generic
      // Settings shortcut (bare requestSettings()) bypass the onboarding hold
      // or pretend the user asked for Models.
      requestSettings("usage")
      flush()
      returnFromSettings()
      flush()
      requestSettings()
      flush()
      expect(mainSurface()).toBe("new-chat")
      expect(asked).toEqual([undefined])

      // Out-of-usage BYOK recovery can also open Models with provider keys revealed.
      openProviderKeys(undefined, { allowDuringSetup: true })
      flush()
      expect(mainSurface()).toBe("settings")
      expect(settingsSurfaceTab()).toBe("models")
      expect(providerKeysRevealPending()).toBe(true)

      returnFromSettings()
      flush()
      requestSettings()
      flush()
      expect(mainSurface()).toBe("new-chat")
      expect(asked).toEqual([undefined, undefined])
    } finally {
      stop()
    }
  })

  it("still holds Billing and recovery Settings requests before consent is accepted", () => {
    const asked: (string | undefined)[] = []
    const stop = answerHeldSettingsRequests((tab) => asked.push(tab))
    try {
      setMainSurface("new-chat")
      setConversationalOnboarding({ uid: "new-account", stage: "consent" })
      flush()

      requestSettings("usage")
      requestSettings("usage", { allowDuringSetup: true })
      openProviderKeys(undefined, { allowDuringSetup: true })
      flush()

      expect(mainSurface()).toBe("new-chat")
      expect(asked).toEqual(["usage", "usage", "models"])
    } finally {
      stop()
    }
  })

  it("keeps today's link for everyone outside onboarding", async () => {
    const { container } = render(() => (
      <ChatAppConnectionsCard
        apps={[
          {
            slug: "slack",
            name: "Slack",
            source: "ditto",
            connectionStatus: "available",
            connectUrl: "/connections/apps?connect=slack&connectSource=ditto",
          },
        ]}
      />
    ))
    await screen.findByRole("link", { name: "Connect Slack" })
    expect(container.querySelector("a[href]")?.getAttribute("href")).toBe(
      "/connections/apps?connect=slack&connectSource=ditto"
    )
  })
})
