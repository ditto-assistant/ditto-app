/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"

const COMPANY_KG_ID = "app_subnet-f9fe90_owner1"

const mocks = vi.hoisted(() => ({
  connections: [] as Array<Record<string, unknown>>,
  graphs: [] as AccessibleKnowledgeGraph[],
  agentsByKg: {} as Record<
    string,
    Array<{ id: string; name: string; kind?: string; status?: string }>
  >,
}))

const companySubnetGraph: AccessibleKnowledgeGraph = {
  alias: "omniaura/ditto/subnet",
  kgID: COMPANY_KG_ID,
  isMain: false,
  isCompanyMain: false,
  appID: "subnet-f9fe90",
  graphSlug: "subnet",
  graphPath: "ditto/subnet",
  mode: "company",
  role: "admin",
  canRead: true,
  canWrite: true,
  name: "Subnet",
  owned: false,
  companyID: "company-omniaura",
  companySlug: "omniaura",
  companyName: "Omniaura",
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-peyton" }) }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: mocks.graphs },
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: (options?: { kg?: string | (() => string | undefined) }) => {
    const resolveKg = () => {
      const raw =
        typeof options?.kg === "function" ? options.kg() : (options?.kg ?? "")
      return !raw || raw === "main" ? "" : raw
    }
    return {
      get data() {
        return { agents: mocks.agentsByKg[resolveKg()] ?? [] }
      },
      isSuccess: true,
      isPending: false,
      isError: false,
      isRefetchError: false,
    }
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () =>
    Promise.resolve({ connections: mocks.connections }),
  fetchDittoAPI: () =>
    Promise.resolve({ ok: { connections: mocks.connections }, err: null }),
}))

import "@/components/modals/Settings/BittensorDiscordDialog"
import { SubnetDiscordSetupCard } from "./SubnetDiscordSetupCard"

describe("SubnetDiscordSetupCard", () => {
  beforeEach(() => {
    mocks.connections = []
    mocks.graphs = [companySubnetGraph]
    mocks.agentsByKg = {
      "": [{ id: "main", name: "Main Ditto", kind: "main", status: "active" }],
      [COMPANY_KG_ID]: [
        {
          id: `main:${COMPANY_KG_ID}`,
          name: "Subnet Main",
          kind: "main",
          status: "active",
        },
        {
          id: "agent-sn118",
          name: "SN118 Guide",
          kind: "chat",
          status: "active",
        },
      ],
    }
  })

  afterEach(() => {
    cleanup()
  })

  it("renders inline setup wizard pre-filled with netuid and current chat agent/space", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <SubnetDiscordSetupCard
          netuid={64}
          author={{
            agentId: "agent-sn118",
            kgId: COMPANY_KG_ID,
            name: "SN118 Guide",
          }}
        />
      </QueryClientProvider>
    ))

    expect(await screen.findByTestId("subnet-discord-setup-card")).toBeTruthy()
    expect(
      await screen.findByText(/Default responder:/i, {}, { timeout: 5000 })
    ).toBeTruthy()
    expect(
      (await screen.findAllByText("SN118 Guide")).length
    ).toBeGreaterThanOrEqual(1)

    const netuidInput = (await screen.findByPlaceholderText(
      "118"
    )) as HTMLInputElement
    expect(netuidInput.value).toBe("64")

    await waitFor(() => {
      const spaceSelect = screen.getByTestId(
        "bittensor-wizard-space"
      ) as HTMLSelectElement
      const agentSelect = screen.getByTestId(
        "bittensor-wizard-agent"
      ) as HTMLSelectElement
      expect(spaceSelect.value).toBe(COMPANY_KG_ID)
      expect(agentSelect.value).toBe("agent-sn118")
    })
  })
})
