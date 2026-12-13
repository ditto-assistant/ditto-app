/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MCPConnection } from "@heyditto/api-client";
import { Toaster } from "@heyditto/console-ui";
import { MCPConnectionsPanel } from "./mcp/MCPConnectionsPanel";

// Organization-owned MCP connections.
//
// Two things these tests exist to stop. A member being handed controls they
// cannot use — the API would refuse them, so offering them is a lie the UI
// tells. And a header value ever appearing in the DOM: the API deliberately
// returns only which headers are set, and a panel that displayed a value would
// mean someone had put one there.

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  startOAuth: vi.fn(),
  runOAuthPopup: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    mcpConnectionAPI: {
      ...actual.mcpConnectionAPI,
      list: mocks.list,
      create: mocks.create,
      update: mocks.update,
      remove: mocks.remove,
      startOAuth: mocks.startOAuth,
    },
  };
});

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, runOAuthPopup: mocks.runOAuthPopup };
});

function connection(overrides: Partial<MCPConnection> = {}): MCPConnection {
  return {
    id: "conn-linear",
    companyId: "omni",
    name: "Linear",
    description: "Issues",
    transport: "streamable_http",
    prefix: "linear",
    connectedByUid: "uid-pat",
    oauthStatus: "connected",
    enabled: true,
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    config: { url: "https://mcp.linear.app/mcp", authType: "oauth", headerNames: [] },
    ...overrides,
  };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(() => (
    <QueryClientProvider client={client}>
      <MCPConnectionsPanel companyId="omni" companyName="Omni Aura" />
      <Toaster />
    </QueryClientProvider>
  ));
}

describe("organization MCP connections", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows a manager the connection and its controls", async () => {
    mocks.list.mockResolvedValue({ connections: [connection()], canManage: true });
    renderPanel();

    await waitFor(() => expect(screen.getByText("Linear")).toBeTruthy());
    expect(screen.getByText("Connected")).toBeTruthy();
    // The prefix is shown because it explains why the tools are named
    // `linear__…` and it is what an endpoint's selection is keyed on.
    expect(screen.getByText("linear__")).toBeTruthy();
    expect(screen.getByRole("button", { name: /remove linear/i })).toBeTruthy();
  });

  it("gives a member no control it would refuse", async () => {
    mocks.list.mockResolvedValue({ connections: [connection()], canManage: false });
    renderPanel();

    await waitFor(() => expect(screen.getByText("Linear")).toBeTruthy());
    expect(screen.getByText(/read-only/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /remove linear/i })).toBeNull();
    expect(screen.queryByTestId("connect-mcp-server")).toBeNull();
  });

  // The state that matters most: the connection still exists and its tools will
  // fail until someone signs in again. "Connected" would be a lie and a bare
  // error would not say what to do.
  it("makes an expired connection actionable", async () => {
    mocks.list.mockResolvedValue({
      connections: [connection({ oauthStatus: "expired" })],
      canManage: true,
    });
    mocks.runOAuthPopup.mockResolvedValue({ status: "completed" });
    renderPanel();

    await waitFor(() => expect(screen.getByText("Needs reconnecting")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /reconnect/i }));
    await waitFor(() => expect(mocks.runOAuthPopup).toHaveBeenCalled());
  });

  it("never renders a header value, only which headers are set", async () => {
    mocks.list.mockResolvedValue({
      connections: [
        connection({
          id: "conn-internal",
          name: "Internal tools",
          oauthStatus: "",
          config: {
            url: "https://tools.internal/mcp",
            authType: "headers",
            headerNames: ["Authorization"],
          },
        }),
      ],
      canManage: true,
    });
    const { container } = renderPanel();

    await waitFor(() => expect(screen.getByText("Internal tools")).toBeTruthy());
    expect(container.textContent).not.toMatch(/bearer/i);
    expect(screen.getByText("API key or headers")).toBeTruthy();
  });

  it("offers the wizard when nothing is connected yet", async () => {
    mocks.list.mockResolvedValue({ connections: [], canManage: true });
    renderPanel();

    await waitFor(() => expect(screen.getByText(/no tool servers connected/i)).toBeTruthy());
    fireEvent.click(screen.getByTestId("connect-mcp-server"));
    await waitFor(() => expect(screen.getByTestId("mcp-connect-wizard")).toBeTruthy());
  });

  it("walks the wizard from where to a saved OAuth connection", async () => {
    mocks.list.mockResolvedValue({ connections: [], canManage: true });
    mocks.create.mockResolvedValue(connection({ oauthStatus: "not_connected" }));
    mocks.startOAuth.mockResolvedValue("https://backroom.heyditto.ai/authorize");
    mocks.runOAuthPopup.mockImplementation(
      async (options: { authorizationURL: () => Promise<string> }) => {
        await options.authorizationURL();
        return { status: "completed" };
      },
    );
    renderPanel();

    await waitFor(() => expect(screen.getByTestId("connect-mcp-server")).toBeTruthy());
    fireEvent.click(screen.getByTestId("connect-mcp-server"));

    fireEvent.click(await screen.findByTestId("mcp-wizard-start"));

    fireEvent.input(screen.getByTestId("mcp-wizard-url"), {
      target: { value: "https://mcp.linear.app/mcp" },
    });
    fireEvent.click(screen.getByTestId("mcp-wizard-connect-oauth"));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    const [, input] = mocks.create.mock.calls[0] as [string, Record<string, unknown>];
    expect(input.name).toBe("Linear");
    // OAuth by default: a person who does not choose gets the flow that does
    // not require them to paste a credential anywhere.
    expect((input.config as { authType: string }).authType).toBe("oauth");

    await waitFor(() => expect(mocks.runOAuthPopup).toHaveBeenCalled());
    expect(mocks.startOAuth).toHaveBeenCalledWith("omni", "conn-linear");
    expect(await screen.findByTestId("mcp-wizard-done")).toBeTruthy();
  });

  // A bearer token over plain http is a credential on the wire. Catching it in
  // the field is better than letting the backend reject it after the fact.
  it("refuses to continue past a non-https server URL", async () => {
    mocks.list.mockResolvedValue({ connections: [], canManage: true });
    renderPanel();

    fireEvent.click(await screen.findByTestId("connect-mcp-server"));
    fireEvent.click(await screen.findByTestId("mcp-wizard-start"));
    fireEvent.input(await screen.findByTestId("mcp-wizard-name"), {
      target: { value: "Local" },
    });
    fireEvent.input(screen.getByTestId("mcp-wizard-url"), {
      target: { value: "http://localhost:3000/mcp" },
    });

    expect(screen.getByText(/must be reachable over https/i)).toBeTruthy();
    expect(screen.getByTestId("mcp-wizard-connect-oauth").hasAttribute("disabled")).toBe(true);
  });

  it("reports a blocked popup instead of appearing to hang", async () => {
    mocks.list.mockResolvedValue({ connections: [], canManage: true });
    mocks.create.mockResolvedValue(connection({ oauthStatus: "not_connected" }));
    mocks.runOAuthPopup.mockResolvedValue({ status: "blocked" });
    renderPanel();

    fireEvent.click(await screen.findByTestId("connect-mcp-server"));
    fireEvent.click(await screen.findByTestId("mcp-wizard-start"));
    fireEvent.input(screen.getByTestId("mcp-wizard-url"), {
      target: { value: "https://mcp.linear.app/mcp" },
    });
    fireEvent.click(screen.getByTestId("mcp-wizard-connect-oauth"));

    expect(await screen.findByText(/blocked the popup/i)).toBeTruthy();
  });
});
