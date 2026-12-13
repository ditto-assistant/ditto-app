/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServiceAccount } from "@heyditto/api-client";
import { ServiceAccountsPanel } from "./service-accounts/ServiceAccountsPanel";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  disable: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    serviceAccountAPI: {
      list: mocks.list,
      create: mocks.create,
      disable: mocks.disable,
      update: mocks.update,
    },
  };
});

const deploy: ServiceAccount = {
  id: "svc-acct-1",
  serviceUid: "svc_4f1c9e1e0d3b4c58",
  companyId: "co-1",
  ownerUid: "uid-pat",
  name: "GitHub Actions · deploy",
  description: "PR review bot",
  status: "active",
  createdByUid: "uid-pat",
  liveKeys: 2,
  spendLimitTokens: 25_000_000_000,
  spendPeriod: "monthly",
  spentTokens: 6_120_000_000,
  createdAt: "2026-08-22T10:00:00Z",
  disabledAt: null,
};
const retired: ServiceAccount = {
  ...deploy,
  id: "svc-acct-2",
  serviceUid: "svc_9a7b2c3d4e5f6071",
  name: "Nightly evals",
  status: "disabled",
  liveKeys: 0,
  disabledAt: "2026-09-05T10:00:00Z",
};

function renderPanel(canManage = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <ServiceAccountsPanel companyId="co-1" contextLabel="Omni Aura" canManage={canManage} />
    </QueryClientProvider>
  ));
}

afterEach(() => {
  cleanup();
  mocks.list.mockReset();
  mocks.create.mockReset();
  mocks.disable.mockReset();
  mocks.update.mockReset();
});

describe("ServiceAccountsPanel", () => {
  it("lists active accounts first with their uid and key count", async () => {
    mocks.list.mockResolvedValue([retired, deploy]);
    renderPanel();
    const rows = await screen.findAllByTestId("service-account-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("GitHub Actions · deploy");
    expect(rows[0]!.textContent).toContain("2 live keys");
    expect(rows[0]!.textContent).toContain("svc_4f1c");
    expect(rows[0]!.textContent).toContain("$6.12 of $25.00 monthly");
    expect(rows[1]!.textContent).toContain("Nightly evals");
    expect(rows[1]!.textContent).toContain("disabled");
    expect(mocks.list).toHaveBeenCalledWith("co-1");
  });

  it("creates an account in the organization and refetches", async () => {
    mocks.list.mockResolvedValue([]);
    mocks.create.mockResolvedValue({ ...deploy, name: "Release bot" });
    renderPanel();
    await screen.findByText(/No service accounts/);
    fireEvent.input(screen.getByTestId("service-account-name"), {
      target: { value: "Release bot" },
    });
    fireEvent.click(screen.getByTestId("create-service-account"));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({
        companyId: "co-1",
        name: "Release bot",
        description: undefined,
        spendLimitTokens: undefined,
        spendPeriod: undefined,
      }),
    );
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it("hides creation and controls from members who cannot manage", async () => {
    mocks.list.mockResolvedValue([deploy]);
    renderPanel(false);
    await screen.findAllByTestId("service-account-row");
    expect(screen.queryByTestId("create-service-account")).toBeNull();
    expect(screen.queryByLabelText(/Disable GitHub Actions/)).toBeNull();
  });

  it("re-enables a disabled account", async () => {
    mocks.list.mockResolvedValue([retired]);
    mocks.update.mockResolvedValue({ ...retired, status: "active" });
    renderPanel();
    fireEvent.click(await screen.findByText("Re-enable"));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("svc-acct-2", { status: "active" }),
    );
  });
});
