import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import ConnectorRecoveryDialog from "./ConnectorRecoveryDialog"

const state = vi.hoisted(() => ({
  loading: (): boolean => false,
  apps: () => [] as { id: string }[],
  retry: vi.fn(),
  openPlans: vi.fn(),
}))
vi.mock("@/components/modals/Settings/useChatApps", () => ({
  useChatApps: () => ({
    loading: () => state.loading(),
    apps: () => state.apps(),
    retryLists: state.retry,
    openPlans: state.openPlans,
    refreshConnections: vi.fn(),
    handleConnect: vi.fn(),
    handleDisconnect: vi.fn(),
  }),
}))
vi.mock("@/components/modals/Settings/ChatAppDialog", () => ({
  ChatAppDialog: (props: {
    app: { id: string }
    onOpenChange: (open: boolean) => void
    onViewPlans: () => void
  }) => (
    <div role="dialog" aria-label={`Manage ${props.app.id}`}>
      <button onClick={props.onViewPlans}>View plans</button>
      <button onClick={() => props.onOpenChange(false)}>Close settings</button>
    </div>
  ),
}))
afterEach(cleanup)

describe("connection recovery dialog", () => {
  it("closes the provider dialog before opening plans", async () => {
    state.loading = () => false
    state.apps = () => [{ id: "slack" }]
    state.openPlans.mockReset()
    const close = vi.fn()
    render(() => (
      <ConnectorRecoveryDialog
        provider="slack"
        providerLabel="Slack"
        onClose={close}
      />
    ))
    const plans = await screen.findByRole("button", { name: "View plans" })
    fireEvent.click(plans)
    expect(close).toHaveBeenCalledOnce()
    expect(state.openPlans).toHaveBeenCalledOnce()
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(
      state.openPlans.mock.invocationCallOrder[0]!
    )
  })
  it("shows loading, retries unavailable settings and opens only the requested provider", async () => {
    const [loading, setLoading] = createSignal(true)
    const [apps, setApps] = createSignal<{ id: string }[]>([])
    state.loading = loading
    state.apps = apps
    state.retry.mockReset()
    const close = vi.fn()
    render(() => (
      <ConnectorRecoveryDialog
        provider="slack"
        providerLabel="Slack"
        onClose={close}
      />
    ))
    expect(screen.getByText("Loading connection settings…")).toBeInTheDocument()
    setLoading(false)
    expect(
      screen.getByText(/Connection settings couldn't be loaded/)
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(state.retry).toHaveBeenCalledOnce()
    setApps([{ id: "telegram" }, { id: "slack" }])
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Manage slack" })
      ).toBeInTheDocument()
    )
    expect(
      screen.queryByRole("dialog", { name: "Manage telegram" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }))
    expect(close).toHaveBeenCalledOnce()
  })
})
