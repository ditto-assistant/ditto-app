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
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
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
})
