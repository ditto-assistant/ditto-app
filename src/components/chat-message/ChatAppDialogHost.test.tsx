import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectStep } from "@/components/modals/Settings/ChatAppDialog"
import {
  setOnboardingReturn,
  takeOnboardingReturn,
} from "@/lib/onboardingReturn"
import ChatAppDialogHost from "./ChatAppDialogHost"

// DITTO-2778: the in-place connect dialog says why it is empty, and the chat
// return marker never outlives the trip it was set for.

const state = vi.hoisted(() => ({
  handleConnect: (() => Promise.resolve({ kind: "done" })) as (
    ...args: unknown[]
  ) => Promise<unknown>,
  dialog: null as null | {
    onConnect: (provider: string, creds: object) => Promise<ConnectStep>
    onOpenChange: (open: boolean) => void
  },
}))
const [apps, setApps] = createSignal<{ id: string; name: string }[]>([])
const [loading, setLoading] = createSignal(false)

vi.mock("@/components/modals/Settings/useChatApps", () => ({
  useChatApps: () => ({
    apps,
    loading,
    error: () => null,
    retryLists: vi.fn(),
    refreshConnections: vi.fn(),
    handleConnect: (...args: unknown[]) => state.handleConnect(...args),
    handleDisconnect: vi.fn(),
    requiresPaidPlan: () => false,
    billingReady: () => true,
    billingError: () => false,
    retryBilling: vi.fn(),
  }),
}))
vi.mock("@/components/modals/Settings/ChatAppDialog", () => ({
  ChatAppDialog: (props: NonNullable<typeof state.dialog>) => {
    state.dialog = props
    return <div data-testid="app-dialog" />
  },
}))

beforeEach(() => {
  setApps([])
  setLoading(false)
  state.dialog = null
  takeOnboardingReturn()
})
afterEach(() => {
  cleanup()
  takeOnboardingReturn()
})

describe("ChatAppDialogHost", () => {
  it("says it is loading while the catalog loads", async () => {
    setLoading(true)
    render(() => <ChatAppDialogHost appId="slack" onClose={vi.fn()} />)
    expect(await screen.findByText("Loading your apps…")).toBeInTheDocument()
  })

  it("says the app is unavailable once the catalog loaded without it", async () => {
    const onClose = vi.fn()
    render(() => <ChatAppDialogHost appId="slack" onClose={onClose} />)
    expect(
      await screen.findByText("This app can't be connected right now.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Loading your apps…")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("clears the chat return when a connect is rejected", async () => {
    setApps([{ id: "slack", name: "Slack" }])
    render(() => <ChatAppDialogHost appId="slack" onClose={vi.fn()} />)
    await screen.findByTestId("app-dialog")
    state.handleConnect = () => Promise.reject(new Error("network"))
    await expect(state.dialog!.onConnect("slack", {})).rejects.toThrow(
      "network"
    )
    expect(takeOnboardingReturn()).toBe("")
  })

  it("keeps the chat return only for a trip to an authorize page", async () => {
    setApps([{ id: "slack", name: "Slack" }])
    const onClose = vi.fn()
    render(() => <ChatAppDialogHost appId="slack" onClose={onClose} />)
    await screen.findByTestId("app-dialog")
    state.handleConnect = () =>
      Promise.resolve({
        kind: "challenge",
        challenge: { kind: "oauth", prompt: "https://x.test", state: "s" },
      })
    await state.dialog!.onConnect("slack", {})
    // The tab is leaving for the authorize page: the marker stays, even if
    // the dialog closes on the way out.
    state.dialog!.onOpenChange(false)
    expect(onClose).toHaveBeenCalledOnce()
    expect(takeOnboardingReturn()).toBe("/")
  })

  it("still returns to the chat when it closed while the connect was pending", async () => {
    setApps([{ id: "slack", name: "Slack" }])
    render(() => <ChatAppDialogHost appId="slack" onClose={vi.fn()} />)
    await screen.findByTestId("app-dialog")
    let resolve!: (step: unknown) => void
    state.handleConnect = () => new Promise((r) => (resolve = r))
    const pending = state.dialog!.onConnect("slack", {})
    state.dialog!.onOpenChange(false)
    resolve({
      kind: "challenge",
      challenge: { kind: "oauth", prompt: "https://x.test", state: "s" },
    })
    await pending
    expect(takeOnboardingReturn()).toBe("/")
  })

  it("clears the chat return when the dialog closes without leaving", async () => {
    setApps([{ id: "slack", name: "Slack" }])
    const onClose = vi.fn()
    render(() => <ChatAppDialogHost appId="slack" onClose={onClose} />)
    await screen.findByTestId("app-dialog")
    setOnboardingReturn("/")
    state.dialog!.onOpenChange(false)
    expect(onClose).toHaveBeenCalledOnce()
    expect(takeOnboardingReturn()).toBe("")
  })
})
