import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import { DiscordBotPanel, SlackBotPanel } from "./AppsTabContent"

const mocks = vi.hoisted(() => ({ connect: vi.fn(), confirm: vi.fn() }))
const status = () => ({
  isLoading: false,
  isPending: false,
  isSuccess: true,
  isRefetchError: false,
  isError: false,
  data: {
    connected: true,
    installs: [
      {
        id: "install-1",
        teamId: "team-1",
        teamName: "Existing team",
        settings: {},
      },
    ],
  },
})
// The panel reads the `discord` flag for "Use your own bot"; off here, so
// these tests cover the Ditto bot's own install controls only.
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
  useFeatures: () => ({ data: undefined, isSuccess: false }),
}))
vi.mock("@/hooks/useDiscord", () => ({
  useDiscordStatus: () => status(),
  useDiscordOAuth: () => ({
    connect: mocks.connect,
    disconnect: vi.fn(),
    isConnecting: () => false,
  }),
}))
vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => status(),
  useSlackOAuth: () => ({
    connect: mocks.connect,
    disconnect: vi.fn(),
    isConnecting: () => false,
  }),
  useUpdateSlackInstall: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({ data: [], isPending: false }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: () => ({ data: [], isPending: false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each(["slack", "discord"])(
  "preserves %s install management while blocking an additional free-plan install",
  (provider) => {
    render(() =>
      provider === "slack" ? (
        <SlackBotPanel paidPlanRequired />
      ) : (
        <DiscordBotPanel paidPlanRequired />
      )
    )
    const add = screen.getByRole("button", {
      name: provider === "slack" ? "Add workspace" : "Add another server",
    })
    expect(add).toBeDisabled()
    fireEvent.click(add)
    flush()
    expect(mocks.connect).not.toHaveBeenCalled()
    const remove = screen.getByRole("button", {
      name:
        provider === "slack"
          ? "Disconnect Existing team"
          : "Remove Existing team",
    })
    expect(remove).toBeEnabled()
    fireEvent.click(remove)
    flush()
    expect(mocks.confirm).toHaveBeenCalledOnce()
  }
)

it.each(["slack", "discord"])(
  "holds %s OAuth while checking, enables eligible access and holds restricted access",
  (provider) => {
    const [checking, setChecking] = createSignal(true)
    const [restricted, setRestricted] = createSignal(false)
    render(() =>
      provider === "slack" ? (
        <SlackBotPanel
          billingChecking={checking()}
          paidPlanRequired={restricted()}
        />
      ) : (
        <DiscordBotPanel
          billingChecking={checking()}
          paidPlanRequired={restricted()}
        />
      )
    )
    const add = screen.getByRole("button", {
      name: provider === "slack" ? "Add workspace" : "Add another server",
    })
    expect(add).toBeDisabled()
    fireEvent.click(add)
    flush()
    expect(mocks.connect).not.toHaveBeenCalled()
    setChecking(false)
    flush()
    expect(add).toBeEnabled()
    fireEvent.click(add)
    flush()
    expect(mocks.connect).toHaveBeenCalledOnce()
    setRestricted(true)
    flush()
    expect(add).toBeDisabled()
    fireEvent.click(add)
    flush()
    expect(mocks.connect).toHaveBeenCalledOnce()
  }
)
