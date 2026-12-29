import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { ChatAccountConnectionCard } from "./ChatAccountConnectionCard"

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("./ChatComposioConnectButton", () => ({
  ChatComposioConnectButton: () => <button type="button">Connect</button>,
}))
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({ isPending: false, refetch: vi.fn() }),
}))
vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({ connect: vi.fn(), isConnecting: () => false }),
}))

afterEach(cleanup)

it.each([
  ["an account", "composio", undefined, "account-reach"],
  ["an MCP server", "mcp", { serverId: "srv-1" }, "mcp-reach"],
])("says who reaches %s before the sign-in", (_, source, mcp, note) => {
  render(() => (
    <ChatAccountConnectionCard
      action={
        {
          kind: "connector_account_action",
          action: "connect",
          app: { source, slug: "notion", name: "Notion", provider: "" },
          mcp,
          message: "",
        } as never
      }
    />
  ))
  expect(screen.getByTestId(note)).toBeInTheDocument()
})
