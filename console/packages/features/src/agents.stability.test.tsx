/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@heyditto/api-client";
import { ChatAgentsPanel } from "./agents/AgentsPanels";

const mocks = vi.hoisted(() => ({ list: vi.fn(), connections: vi.fn() }));

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({ user: () => ({ userID: "user-1" }) }),
  };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    chatAgentAPI: {
      ...actual.chatAgentAPI,
      list: mocks.list,
      connections: mocks.connections,
    },
  };
});

const agent = {
  id: "agent-1",
  name: "Deploy bot",
  kind: "worker",
  status: "active",
  pinned: false,
  kgId: "",
  threadCount: 2,
  connections: [],
  lastActivityAt: "2026-09-09T12:00:00Z",
};

afterEach(() => cleanup());

describe("ChatAgentsPanel stability", () => {
  it("retains an open connection draft and focus when a same-ID agent query refreshes", async () => {
    let resolveReset!: (agents: (typeof agent)[]) => void;
    const resetResponse = new Promise<(typeof agent)[]>((resolve) => {
      resolveReset = resolve;
    });
    mocks.list.mockResolvedValueOnce([agent]).mockReturnValueOnce(resetResponse);
    mocks.connections.mockResolvedValue([]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ChatAgentsPanel />
      </QueryClientProvider>
    ));

    fireEvent.click(await screen.findByText("Deploy bot"));
    const row = screen.getByRole("button", { name: /Deploy bot/ });
    const draft = await screen.findByPlaceholderText("Claude Code · laptop");
    draft.focus();
    fireEvent.input(draft, { target: { value: "Local connection draft" } });
    const reset = client.resetQueries({ queryKey: queryKeys.chatAgents });

    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
    expect(screen.getByDisplayValue("Local connection draft")).toBe(draft);
    expect(document.activeElement).toBe(draft);
    resolveReset([{ ...agent, threadCount: 3 }]);
    await reset;

    await waitFor(() =>
      expect((screen.getByDisplayValue("Local connection draft") as HTMLInputElement).value).toBe(
        "Local connection draft",
      ),
    );
    await waitFor(() => expect(row.textContent).toContain("3 threads"));
    expect(document.activeElement).toBe(draft);
  });
});
