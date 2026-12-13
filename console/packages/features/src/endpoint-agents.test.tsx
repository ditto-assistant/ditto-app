/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InferenceEndpoint } from "@heyditto/api-client";
import { EndpointAgents } from "./endpoints/EndpointAgents";

const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  set: vi.fn(),
  locations: vi.fn(),
  agents: vi.fn(),
}));
vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: { ...actual.inferenceAPI, agents: mocks.scope, setAgents: mocks.set },
    graphAPI: { ...actual.graphAPI, readableLocations: mocks.locations },
    chatAgentAPI: { ...actual.chatAgentAPI, list: mocks.agents },
  };
});

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue({
    writeAgent: { agentId: "legacy", kgId: "space-main" },
    readScope: "legacy",
    readAgents: [],
  });
  mocks.locations.mockResolvedValue([
    { kgID: "space-main", name: "Main space", canWrite: true },
    { kgID: "space-child", name: "Child space", canWrite: false },
  ]);
  mocks.agents.mockImplementation(async ({ kg }: { kg: string }) =>
    kg === "space-main"
      ? [
          { id: "legacy", name: "Legacy", status: "active" },
          { id: "work", name: "Work", status: "active" },
        ]
      : [{ id: "research", name: "Research", status: "active" }],
  );
  mocks.set.mockImplementation(async (_id, input) => ({ ...input, readScope: "agents" }));
});

it("saves one writer and readers across spaces without changing the original scope before save", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointAgents endpoint={{ id: "endpoint-1" } as InferenceEndpoint} canManage />
    </QueryClientProvider>
  ));
  const owner = await screen.findByRole("combobox", { name: "Session owner" });
  await waitFor(() => expect((owner as HTMLSelectElement).value).toContain("legacy"));
  const reader = await screen.findByRole("checkbox", { name: /Research/ });
  fireEvent.change(owner, { target: { value: JSON.stringify(["space-main", "work"]) } });
  fireEvent.click(reader);
  expect(mocks.set).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save agent access" }));
  await waitFor(() =>
    expect(mocks.set).toHaveBeenCalledWith("endpoint-1", {
      writeAgent: { agentId: "work", kgId: "space-main" },
      readAgents: [{ agentId: "research", kgId: "space-child" }],
    }),
  );
});

it("allows an initial writer selection for a new router", async () => {
  mocks.scope.mockResolvedValue({ writeAgent: null, readScope: "legacy", readAgents: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointAgents
        endpoint={{ id: "new-router", kgId: "space-main" } as InferenceEndpoint}
        canManage
      />
    </QueryClientProvider>
  ));
  const owner = await screen.findByRole("combobox", { name: "Session owner" });
  await waitFor(() => expect(owner.querySelectorAll("option").length).toBeGreaterThan(1));
  fireEvent.change(owner, { target: { value: JSON.stringify(["space-main", "work"]) } });
  fireEvent.click(screen.getByRole("button", { name: "Save agent access" }));
  await waitFor(() =>
    expect(mocks.set).toHaveBeenCalledWith("new-router", {
      writeAgent: { agentId: "work", kgId: "space-main" },
      readAgents: [],
    }),
  );
});
