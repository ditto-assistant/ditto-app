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

const mocks = vi.hoisted(() => ({
  connections: [] as Array<Record<string, unknown>>,
  startChallenge: vi.fn(),
  confirmConnection: vi.fn(),
  updateConnection: vi.fn(),
  testWebhook: vi.fn(),
  disconnectConnection: vi.fn(),
  copyText: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-peyton" }) }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    data: {
      agents: [
        { id: "main", name: "Main Ditto", archived: false },
        { id: "agent-sn118", name: "SN118 Ops Agent", archived: false },
      ],
    },
    isPending: false,
    isError: false,
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (opts: { onConfirm: () => void }) =>
      opts.onConfirm(),
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (text: string) => {
    mocks.copyText(text)
    return Promise.resolve()
  },
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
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
    mocks.startChallenge.mockReset()
    mocks.confirmConnection.mockReset()
    mocks.updateConnection.mockReset()
    mocks.testWebhook.mockReset()
    mocks.disconnectConnection.mockReset()
    mocks.copyText.mockReset()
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
})
