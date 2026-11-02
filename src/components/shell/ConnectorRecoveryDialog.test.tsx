import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import ConnectorRecoveryDialog from "./ConnectorRecoveryDialog"

const state = vi.hoisted(() => ({
  loading: (): boolean => false,
  apps: () => [] as { id: string }[],
  retry: vi.fn(),
}))
vi.mock("@/components/modals/Settings/useChatApps", () => ({
  useChatApps: () => ({
    loading: () => state.loading(),
    apps: () => state.apps(),
    retryLists: state.retry,
    refreshConnections: vi.fn(),
    handleConnect: vi.fn(),
    handleDisconnect: vi.fn(),
  }),
}))
vi.mock("@/components/modals/Settings/ChatAppDialog", () => ({
  ChatAppDialog: (props: {
    app: { id: string }
    onOpenChange: (open: boolean) => void
  }) => (
    <div role="dialog" aria-label={`Manage ${props.app.id}`}>
      <button onClick={() => props.onOpenChange(false)}>Close settings</button>
    </div>
  ),
}))
afterEach(cleanup)

describe("connection recovery dialog", () => {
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
    flush()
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
