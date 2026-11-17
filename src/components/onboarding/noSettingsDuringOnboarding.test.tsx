import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import {
  mainSurface,
  requestSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  answerHeldSettingsRequests,
  settingsHeld,
  setSettingsHeld,
} from "@/lib/settingsHold"
import { setTestFlags } from "@/test/featureFlags"
import { setConversationalOnboarding } from "./conversationalOnboardingState"

// DITTO-2778: during conversational onboarding nothing opens Settings.
// The simulator walk (scripts/tests/simulator-onboarding-no-settings.ts)
// covers the surfaces end to end; these pin the two mechanisms.

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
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
const host = vi.hoisted(() => ({ opened: [] as (string | null)[] }))
vi.mock("@/components/chat-message/ChatAppDialogHost", () => ({
  default: (props: { appId: string | null }) => {
    host.opened.push(props.appId)
    return <div data-testid="in-place-dialog">{props.appId}</div>
  },
}))

beforeEach(() => {
  setTestFlags({ chat_app_discovery: true })
  host.opened = []
})
afterEach(() => {
  cleanup()
  setConversationalOnboarding(null)
  setSettingsHeld(false)
  flush()
  setTestFlags({})
})

describe("Settings during conversational onboarding", () => {
  it("is held exactly while an account is in the flow", () => {
    setConversationalOnboarding({ uid: "new-account", stage: "consent" })
    flush()
    expect(settingsHeld()).toBe(true)
    setConversationalOnboarding({ uid: "new-account", stage: "agents" })
    flush()
    expect(settingsHeld()).toBe(true)
    setConversationalOnboarding(null)
    flush()
    expect(settingsHeld()).toBe(false)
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

  it("connects a chat app in place instead of linking to Settings", async () => {
    const app = {
      slug: "slack",
      name: "Slack",
      source: "ditto" as const,
      connectionStatus: "available" as const,
      connectUrl: "/connections/apps?connect=slack&connectSource=ditto",
    }
    setConversationalOnboarding({ uid: "new-account", stage: "chat" })
    flush()
    const { container } = render(() => <ChatAppConnectionsCard apps={[app]} />)
    const tile = await screen.findByRole("button", { name: "Connect Slack" })
    expect(
      [...container.querySelectorAll("a[href]")].map((a) =>
        a.getAttribute("href")
      )
    ).toEqual([])
    await fireEvent.click(tile)
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("in-place-dialog")).toHaveTextContent("slack")
    )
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
