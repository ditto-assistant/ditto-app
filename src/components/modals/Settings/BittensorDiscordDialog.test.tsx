/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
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
  agentQueryErrorsByKg: {} as Record<string, boolean>,
  startChallenge: vi.fn(),
  confirmConnection: vi.fn(),
  updateConnection: vi.fn(),
  testWebhook: vi.fn(),
  disconnectConnection: vi.fn(),
  copyText: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

const personalGraph: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "user_memories_peyton",
  isMain: true,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "Personal Space",
  owned: true,
}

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

const readOnlyCompanyGraph: AccessibleKnowledgeGraph = {
  alias: "omniaura/readonly",
  kgID: "app_readonly_owner1",
  isMain: false,
  isCompanyMain: false,
  appID: "readonly",
  graphSlug: "readonly",
  graphPath: "readonly",
  mode: "company",
  role: "viewer",
  canRead: true,
  canWrite: false,
  name: "Read Only Space",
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
  useChatAgents: (options?: {
    kg?: string | (() => string | undefined)
    enabled?: () => boolean
    dittoAgentsOnly?: boolean
  }) => {
    const resolveKg = () => {
      const raw =
        typeof options?.kg === "function" ? options.kg() : (options?.kg ?? "")
      return !raw || raw === "main" ? "" : raw
    }
    return {
      get data() {
        const kg = resolveKg()
        if (mocks.agentQueryErrorsByKg[kg]) return undefined
        return {
          agents: mocks.agentsByKg[kg] ?? [],
        }
      },
      get isSuccess() {
        return !mocks.agentQueryErrorsByKg[resolveKg()]
      },
      isPending: false,
      get isError() {
        return Boolean(mocks.agentQueryErrorsByKg[resolveKg()])
      },
      isRefetchError: false,
    }
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (opts: { onConfirm: () => void }) =>
      opts.onConfirm(),
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (text: string) => Promise.resolve(mocks.copyText(text)),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
}))

vi.mock("@/api/bittensorDiscord", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/bittensorDiscord")>()
  return {
    ...actual,
    startBittensorDiscordChallenge: (...args: unknown[]) =>
      mocks.startChallenge(...args),
    confirmBittensorDiscordConnection: (...args: unknown[]) =>
      mocks.confirmConnection(...args),
    updateBittensorDiscordConnection: (...args: unknown[]) =>
      mocks.updateConnection(...args),
    testBittensorDiscordWebhook: (...args: unknown[]) =>
      mocks.testWebhook(...args),
    disconnectBittensorDiscordConnection: (...args: unknown[]) =>
      mocks.disconnectConnection(...args),
  }
})

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () =>
    Promise.resolve({ connections: mocks.connections }),
  fetchDittoAPI: () =>
    Promise.resolve({ ok: { connections: mocks.connections }, err: null }),
}))

import { BittensorDiscordDialog } from "./BittensorDiscordDialog"

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <BittensorDiscordDialog open={true} onOpenChange={() => {}} />
    </QueryClientProvider>
  ))
}

describe("BittensorDiscordDialog", () => {
  beforeEach(() => {
    mocks.connections = []
    mocks.graphs = [personalGraph, companySubnetGraph, readOnlyCompanyGraph]
    mocks.agentQueryErrorsByKg = {}
    mocks.agentsByKg = {
      "": [
        { id: "main", name: "Main Ditto", kind: "main", status: "active" },
        {
          id: "agent-sn118",
          name: "SN118 Ops Agent",
          kind: "chat",
          status: "active",
        },
      ],
      [COMPANY_KG_ID]: [
        {
          id: `main:${COMPANY_KG_ID}`,
          name: "Subnet Main",
          kind: "main",
          status: "active",
        },
        {
          id: "1744000123456",
          name: "SN118 Org Bot",
          kind: "chat",
          status: "active",
        },
      ],
    }
    mocks.startChallenge.mockReset()
    mocks.confirmConnection.mockReset()
    mocks.updateConnection.mockReset()
    mocks.testWebhook.mockReset()
    mocks.disconnectConnection.mockReset()
    mocks.copyText.mockReset()
    mocks.copyText.mockReturnValue(true)
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it("walks a subnet owner from Step 1 to copy-paste commands to confirmed webhook ping", async () => {
    mocks.startChallenge.mockResolvedValue({
      ok: {
        connection: {
          id: "conn-118",
          netuid: 118,
          status: "pending_challenge",
          agentId: "main",
          mentionRoleName: "SN118 Agent",
        },
        challengeId: "ch-118",
        netuid: 118,
        remark: "discord-gateway:register:118:deadbeef",
        expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
        ttlSeconds: 840,
        signingCommands: {
          netuid: 118,
          remark: "discord-gateway:register:118:deadbeef",
          ownerColdkeyBtcli:
            'btcli tx remark --remark "discord-gateway:register:118:deadbeef" -w <wallet_name> --network finney',
          ownerProxyNote: "ProxyType::Owner excludes System.remark",
          ownerProxyPython: 'call_function="subnet_owner_remark"',
          ownerProxyBtcli: "btcli tx remark --proxy-for <owner>",
          hardwareLedgerBtcli:
            'btcli tx remark --remark "discord-gateway:register:118:deadbeef" -w <wallet_name> --ledger --network finney',
          hardwareExtensionBtcli:
            'btcli tx remark --remark "discord-gateway:register:118:deadbeef" -w <wallet_name> --signer extension --network finney',
          pythonSdkDirect: 'call_function="subnet_owner_remark"',
        },
      },
      err: null,
    })

    mocks.confirmConnection.mockResolvedValue({
      ok: {
        status: "confirmed",
        connection: {
          id: "conn-118",
          netuid: 118,
          status: "active",
          agentId: "main",
          mentionRoleName: "SN118 Agent",
          mentionRoleId: "role-118",
          channelName: "118",
        },
        webhookSynced: true,
        webhookTest: {
          ok: true,
          status_code: 200,
          latency_ms: 29,
        },
      },
      err: null,
    })

    renderDialog()

    // Step 1: Generate challenge for SN118
    const generateBtn = await screen.findByRole("button", {
      name: /Generate Finney challenge/i,
    })
    await fireEvent.click(generateBtn)

    // Step 2: Displays remark, btcli command, and proxy tab
    expect(
      (await screen.findAllByText(/discord-gateway:register:118:deadbeef/))
        .length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/btcli tx remark --remark/)).toBeTruthy()

    // Switch to Owner Proxy tab to inspect ProxyType::Owner snippet
    await fireEvent.click(screen.getByRole("button", { name: /Owner Proxy/i }))
    expect(
      screen.getAllByText(/subnet_owner_remark/).length
    ).toBeGreaterThanOrEqual(1)

    // Step 3: Verify & connect
    await fireEvent.click(
      screen.getByRole("button", {
        name: /I submitted the remark — verify & connect/i,
      })
    )

    await waitFor(() => {
      expect(screen.getByText(/is live and connected to Ditto!/i)).toBeTruthy()
    })
    expect(
      screen.getByText(/Synthetic webhook test ping verified/i)
    ).toBeTruthy()
  })

  it("lets the Connect Wizard pick a writable company Space, loads its agents, resets invalid agentId, and sends kgId", async () => {
    mocks.startChallenge.mockResolvedValue({
      ok: {
        connection: {
          id: "conn-118-org",
          netuid: 118,
          status: "pending_challenge",
          agentId: "1744000123456",
          kgId: COMPANY_KG_ID,
          mentionRoleName: "SN118 Agent",
        },
        challengeId: "ch-118-org",
        netuid: 118,
        remark: "discord-gateway:register:118:orgnonce",
        expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
        ttlSeconds: 840,
        signingCommands: {
          netuid: 118,
          remark: "discord-gateway:register:118:orgnonce",
          ownerColdkeyBtcli: "btcli tx remark",
          ownerProxyNote: "note",
          ownerProxyPython: "py",
          ownerProxyBtcli: "btcli",
          hardwareLedgerBtcli: "ledger",
          hardwareExtensionBtcli: "ext",
          pythonSdkDirect: "sdk",
        },
      },
      err: null,
    })

    renderDialog()

    const spaceSelect = (await screen.findByTestId(
      "bittensor-wizard-space"
    )) as HTMLSelectElement
    const agentSelect = screen.getByTestId(
      "bittensor-wizard-agent"
    ) as HTMLSelectElement

    // Read-only company spaces must not be offered as writable destinations.
    expect(spaceSelect.textContent).toContain("Personal Space")
    expect(spaceSelect.textContent).toContain("ditto / Subnet")
    expect(spaceSelect.textContent).not.toContain("Read Only Space")

    // Pick a personal agent first, then switch Space -> agent resets to "main".
    await fireEvent.change(agentSelect, { target: { value: "agent-sn118" } })
    expect(agentSelect.value).toBe("agent-sn118")

    await fireEvent.change(spaceSelect, { target: { value: COMPANY_KG_ID } })
    await waitFor(() => {
      expect(agentSelect.value).toBe("main")
      expect(agentSelect.textContent).toContain("SN118 Org Bot")
      expect(agentSelect.textContent).not.toContain("SN118 Ops Agent")
    })

    // Select the company-space agent and start challenge.
    await fireEvent.change(agentSelect, { target: { value: "1744000123456" } })
    await fireEvent.click(
      screen.getByRole("button", { name: /Generate Finney challenge/i })
    )

    await waitFor(() => {
      expect(mocks.startChallenge).toHaveBeenCalledWith(
        "user-peyton",
        expect.objectContaining({
          netuid: 118,
          agentId: "1744000123456",
          kgId: COMPANY_KG_ID,
        })
      )
    })
  })

  it("displays company Space badge + resolved agent name on ConnectedSubnetCard and sends kgId on configure save", async () => {
    mocks.connections = [
      {
        id: "conn-118-org",
        netuid: 118,
        status: "active",
        agentId: "1744000123456",
        kgId: COMPANY_KG_ID,
        channelName: "118",
        subnetName: "Omniaura",
        mentionRoleName: "SN118 Agent",
        mentionRoleId: "role-118",
        onlyWhenMentioned: true,
        ignoreSelf: true,
        ignoreBots: true,
        includeThreads: true,
        debounceMs: 1500,
        instructions: "Be helpful",
        challengeRemark: "",
        challengeExpiresAt: null,
        signingCommands: null,
      },
    ]

    mocks.updateConnection.mockResolvedValue({
      ok: {
        ...mocks.connections[0],
        agentId: "agent-sn118",
        kgId: "",
      },
      err: null,
    })

    renderDialog()

    // Summary row shows resolved company-space agent name (not raw numeric ID) and Space label.
    expect(await screen.findByText("SN118 Org Bot")).toBeTruthy()
    expect(screen.queryByText("1744000123456")).toBeNull()
    expect(screen.getByText("Omniaura / ditto / Subnet")).toBeTruthy()

    // Open Configure editor: initialized with company Space and its agent.
    await fireEvent.click(screen.getByRole("button", { name: /^Configure$/i }))

    const spaceSelect = (await screen.findByTestId(
      "bittensor-card-space-conn-118-org"
    )) as HTMLSelectElement
    const agentSelect = screen.getByTestId(
      "bittensor-card-agent-conn-118-org"
    ) as HTMLSelectElement

    expect(spaceSelect.value).toBe(COMPANY_KG_ID)
    expect(agentSelect.value).toBe("1744000123456")

    // Switch Space to Personal Space (""): agent resets to "main" and personal agents load.
    await fireEvent.change(spaceSelect, { target: { value: "" } })
    await waitFor(() => {
      expect(agentSelect.value).toBe("main")
      expect(agentSelect.textContent).toContain("SN118 Ops Agent")
    })

    // Pick a personal agent and save: update mutation includes kgId: "".
    await fireEvent.change(agentSelect, { target: { value: "agent-sn118" } })
    await fireEvent.click(
      screen.getByRole("button", { name: /Save & sync webhook/i })
    )

    await waitFor(() => {
      expect(mocks.updateConnection).toHaveBeenCalledWith(
        "user-peyton",
        "conn-118-org",
        expect.objectContaining({
          agentId: "agent-sn118",
          kgId: "",
        })
      )
    })
  })

  it("disables Save when switching back to a Space whose agents query errors leaves an invalid agent selected", async () => {
    mocks.connections = [
      {
        id: "conn-118-org",
        netuid: 118,
        status: "active",
        agentId: "1744000123456",
        kgId: COMPANY_KG_ID,
        channelName: "118",
        subnetName: "Omniaura",
        mentionRoleName: "SN118 Agent",
        mentionRoleId: "role-118",
        onlyWhenMentioned: true,
        ignoreSelf: true,
        ignoreBots: true,
        includeThreads: true,
        debounceMs: 1500,
        instructions: "",
        challengeRemark: "",
        challengeExpiresAt: null,
        signingCommands: null,
      },
    ]

    renderDialog()

    await fireEvent.click(
      await screen.findByRole("button", { name: /^Configure$/i })
    )

    const spaceSelect = (await screen.findByTestId(
      "bittensor-card-space-conn-118-org"
    )) as HTMLSelectElement
    const agentSelect = screen.getByTestId(
      "bittensor-card-agent-conn-118-org"
    ) as HTMLSelectElement

    // Switch to Personal Space and pick a personal agent.
    await fireEvent.change(spaceSelect, { target: { value: "" } })
    await waitFor(() => {
      expect(agentSelect.value).toBe("main")
    })
    await fireEvent.change(agentSelect, { target: { value: "agent-sn118" } })
    expect(agentSelect.value).toBe("agent-sn118")

    // Now fail the company Space agents query and switch back to the connection's Space.
    mocks.agentQueryErrorsByKg[COMPANY_KG_ID] = true
    await fireEvent.change(spaceSelect, { target: { value: COMPANY_KG_ID } })

    const saveBtn = screen.getByRole("button", {
      name: /Save & sync webhook/i,
    }) as HTMLButtonElement
    await waitFor(() => {
      expect(saveBtn.disabled).toBe(true)
    })
    await fireEvent.click(saveBtn)
    expect(mocks.updateConnection).not.toHaveBeenCalled()
  })

  it("shows an error toast instead of Copied when clipboard write fails", async () => {
    mocks.copyText.mockReturnValue(false)
    mocks.startChallenge.mockResolvedValue({
      ok: {
        connection: {
          id: "conn-118",
          netuid: 118,
          status: "pending_challenge",
          agentId: "main",
          mentionRoleName: "SN118 Agent",
        },
        challengeId: "ch-118",
        netuid: 118,
        remark: "discord-gateway:register:118:deadbeef",
        expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
        ttlSeconds: 840,
        signingCommands: {
          netuid: 118,
          remark: "discord-gateway:register:118:deadbeef",
          ownerColdkeyBtcli:
            "btcli tx remark --remark 'discord-gateway:register:118:deadbeef' -w <wallet_name> --network finney",
          ownerProxyNote: "ProxyType::Owner excludes System.remark",
          ownerProxyPython: 'call_function="subnet_owner_remark"',
          ownerProxyBtcli: "btcli tx remark --proxy-for <owner>",
          hardwareLedgerBtcli: "btcli tx remark --ledger",
          hardwareExtensionBtcli: "btcli tx remark --signer extension",
          pythonSdkDirect: 'call_function="subnet_owner_remark"',
        },
      },
      err: null,
    })

    renderDialog()
    await fireEvent.click(
      await screen.findByRole("button", { name: /Generate Finney challenge/i })
    )
    const copyBtns = await screen.findAllByRole("button", { name: /^Copy$/i })
    await fireEvent.click(copyBtns[0]!)

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Failed to copy to clipboard"
      )
    })
    expect(screen.queryByRole("button", { name: /^Copied$/i })).toBeNull()
  })

  it("keeps polling alive across transient confirmation errors while challenge is valid", async () => {
    vi.useFakeTimers()
    try {
      mocks.startChallenge.mockResolvedValue({
        ok: {
          connection: {
            id: "conn-118",
            netuid: 118,
            status: "pending_challenge",
            agentId: "main",
            mentionRoleName: "SN118 Agent",
          },
          challengeId: "ch-118",
          netuid: 118,
          remark: "discord-gateway:register:118:deadbeef",
          expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
          ttlSeconds: 840,
          signingCommands: {
            netuid: 118,
            remark: "discord-gateway:register:118:deadbeef",
            ownerColdkeyBtcli: "btcli tx remark",
            ownerProxyNote: "note",
            ownerProxyPython: "py",
            ownerProxyBtcli: "btcli",
            hardwareLedgerBtcli: "ledger",
            hardwareExtensionBtcli: "ext",
            pythonSdkDirect: "sdk",
          },
        },
        err: null,
      })

      mocks.confirmConnection
        .mockResolvedValueOnce({
          ok: null,
          err: { status: 503, message: "Temporary gateway error" },
        })
        .mockResolvedValueOnce({
          ok: {
            status: "confirmed",
            connection: {
              id: "conn-118",
              netuid: 118,
              status: "active",
              agentId: "main",
              mentionRoleName: "SN118 Agent",
              mentionRoleId: "role-118",
              channelName: "118",
            },
            webhookSynced: true,
          },
          err: null,
        })

      renderDialog()
      await vi.advanceTimersByTimeAsync(10)
      await fireEvent.click(
        screen.getByRole("button", { name: /Generate Finney challenge/i })
      )
      await vi.advanceTimersByTimeAsync(10)
      await fireEvent.click(
        screen.getByRole("button", {
          name: /I submitted the remark — verify & connect/i,
        })
      )
      await vi.advanceTimersByTimeAsync(10)
      expect(mocks.confirmConnection).toHaveBeenCalledTimes(1)

      // Next automatic 4s poll should still fire and recover.
      await vi.advanceTimersByTimeAsync(4100)
      expect(mocks.confirmConnection).toHaveBeenCalledTimes(2)
      expect(screen.getByText(/is live and connected to Ditto!/i)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it("returns to configure step with an error when resuming a challenge without signingCommands", async () => {
    mocks.connections = [
      {
        id: "conn-expired",
        netuid: 118,
        status: "pending_challenge",
        agentId: "main",
        mentionRoleName: "SN118 Agent",
        onlyWhenMentioned: false,
        ignoreSelf: true,
        ignoreBots: true,
        includeThreads: true,
        debounceMs: 1500,
        instructions: "",
        challengeRemark: "discord-gateway:register:118:expirednonce",
        challengeExpiresAt: null,
        signingCommands: null,
      },
    ]

    renderDialog()
    const resumeBtn = await screen.findByRole("button", {
      name: /Resume verification/i,
    })
    await fireEvent.click(resumeBtn)

    await waitFor(() => {
      expect(
        screen.getByText(/Challenge expired or signing commands unavailable/i)
      ).toBeTruthy()
    })
    expect(
      screen.getByRole("button", { name: /Generate Finney challenge/i })
    ).toBeTruthy()
  })

  it("stops automatic finality polling on non-retryable confirmation errors", async () => {
    vi.useFakeTimers()
    try {
      mocks.startChallenge.mockResolvedValue({
        ok: {
          connection: {
            id: "conn-118",
            netuid: 118,
            status: "pending_challenge",
            agentId: "main",
            mentionRoleName: "SN118 Agent",
          },
          challengeId: "ch-118",
          netuid: 118,
          remark: "discord-gateway:register:118:deadbeef",
          expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
          ttlSeconds: 840,
          signingCommands: {
            netuid: 118,
            remark: "discord-gateway:register:118:deadbeef",
            ownerColdkeyBtcli: "btcli tx remark",
            ownerProxyNote: "ProxyType::Owner excludes System.remark",
            ownerProxyPython: "python",
            ownerProxyBtcli: "btcli",
            hardwareLedgerBtcli: "btcli --ledger",
            hardwareExtensionBtcli: "btcli --signer extension",
            pythonSdkDirect: "python",
          },
        },
        err: null,
      })

      mocks.confirmConnection.mockResolvedValue({
        ok: null,
        err: {
          status: 403,
          code: "subnet_discord_gateway_forbidden",
          message: "Remark signer is not the subnet owner",
        },
      })

      renderDialog()
      await vi.advanceTimersByTimeAsync(10)
      await fireEvent.click(
        screen.getByRole("button", { name: /Generate Finney challenge/i })
      )
      await vi.advanceTimersByTimeAsync(10)
      await fireEvent.click(
        screen.getByRole("button", {
          name: /I submitted the remark — verify & connect/i,
        })
      )
      await vi.advanceTimersByTimeAsync(10)
      expect(mocks.confirmConnection).toHaveBeenCalledTimes(1)

      // Non-retryable 403 must stop automatic 4s polling.
      await vi.advanceTimersByTimeAsync(12_000)
      expect(mocks.confirmConnection).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
