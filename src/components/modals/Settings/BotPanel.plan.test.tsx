import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import { DiscordBotPanel, SlackBotPanel } from "./AppsTabContent"

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  confirm: vi.fn(),
  disconnect: vi.fn(),
  installs: undefined as Array<Record<string, unknown>> | undefined,
}))
const status = () => ({
  isLoading: false,
  isPending: false,
  isSuccess: true,
  isRefetchError: false,
  isError: false,
  data: {
    connected: true,
    installs: mocks.installs ?? [
      {
        id: "install-1",
        teamId: "team-1",
        teamName: "Existing team",
        settings: {},
      },
    ],
  },
})
vi.mock("@/hooks/useDiscord", () => ({
  useDiscordStatus: () => status(),
  useDiscordOAuth: () => ({
    connect: mocks.connect,
    disconnect: mocks.disconnect,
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
  mocks.installs = undefined
})

it("identifies and disconnects only the selected customer bot in a shared server", () => {
  mocks.installs = [
    {
      id: "canonical",
      teamId: "server",
      teamName: "Same server",
      settings: {},
    },
    ...["111", "222"].map((id) => ({
      id: `install-${id}`,
      teamId: "server",
      teamName: "Same server",
      settings: {},
      botIdentity: "byob",
      botApplicationId: id,
    })),
  ]
  render(() => <DiscordBotPanel />)
  flush()
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Same server · 222" })
  )
  const confirmation = mocks.confirm.mock.calls[0][0]
  expect(confirmation.content).toContain("Your bot stays in the server")
  confirmation.onConfirm()
  expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith("install-222")
  expect(
    screen.getByRole("button", { name: "Remove Same server · 111" })
  ).toBeInTheDocument()
  expect(
    screen.getByRole("button", { name: /^Remove Same server$/ })
  ).toBeInTheDocument()
})

it("distinguishes an older customer-bot response without an application ID", () => {
  mocks.installs = [
    { id: "official", teamId: "server", teamName: "Same server", settings: {} },
    {
      id: "older-byob",
      teamId: "server",
      teamName: "Same server",
      settings: {},
      botIdentity: "byob",
    },
  ]
  render(() => <DiscordBotPanel />)
  flush()
  expect(
    screen.getByRole("button", { name: /^Remove Same server$/ })
  ).toBeInTheDocument()
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Same server · Your bot" })
  )
  mocks.confirm.mock.calls[0][0].onConfirm()
  expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith("older-byob")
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
