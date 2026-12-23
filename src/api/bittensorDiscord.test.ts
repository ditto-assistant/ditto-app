import { describe, expect, it } from "vitest"
import {
  BittensorDiscordConnectionSchema,
  BittensorDiscordConnectionsListSchema,
  ConfirmResultSchema,
  type StartBittensorDiscordChallengeInput,
  StartChallengeResultSchema,
  type UpdateBittensorDiscordInput,
} from "./bittensorDiscord"

describe("bittensorDiscord API schemas", () => {
  it("parses start challenge responses with signing commands", () => {
    const parsed = StartChallengeResultSchema.parse({
      connection: {
        id: "conn-118",
        netuid: 118,
        status: "pending_challenge",
        agentId: "main",
        mentionRoleName: "SN118 Agent",
      },
      challengeId: "ch-1",
      netuid: 118,
      remark: "discord-gateway:register:118:abc",
      expiresAt: "2026-12-22T18:00:00Z",
      ttlSeconds: 900,
      signingCommands: {
        netuid: 118,
        remark: "discord-gateway:register:118:abc",
        ownerColdkeyBtcli:
          'btcli tx remark --remark "discord-gateway:register:118:abc" -w <wallet_name> --network finney',
        ownerProxyNote: "Use subnet_owner_remark",
        ownerProxyPython: "subtensor.substrate.compose_call(...)",
        ownerProxyBtcli: "btcli tx remark ...",
        hardwareLedgerBtcli: "btcli tx remark ... --ledger",
        hardwareExtensionBtcli: "btcli tx remark ... --signer extension",
        pythonSdkDirect: "subtensor.substrate.compose_call(...)",
      },
    })
    expect(parsed.netuid).toBe(118)
    expect(parsed.signingCommands.ownerColdkeyBtcli).toContain(
      "discord-gateway:register:118:abc"
    )
  })

  it("parses confirm responses and live webhook health", () => {
    const parsed = ConfirmResultSchema.parse({
      status: "confirmed",
      connection: {
        id: "conn-118",
        netuid: 118,
        status: "active",
        channelName: "118",
        mentionRoleName: "SN118 Agent",
        mentionRoleId: "role-118",
        webhookHealth: {
          total_delivered: 12,
          total_failed: 0,
          consecutive_failures: 0,
        },
      },
      webhookSynced: true,
      webhookTest: {
        ok: true,
        status_code: 200,
        latency_ms: 42.3,
      },
    })
    expect(parsed.status).toBe("confirmed")
    expect(parsed.webhookTest?.ok).toBe(true)
    expect(parsed.connection.webhookHealth?.total_delivered).toBe(12)
  })

  it("coerces null connections list to an empty array", () => {
    const parsed = BittensorDiscordConnectionsListSchema.parse({
      connections: null,
    })
    expect(parsed.connections).toEqual([])
  })

  it("parses and preserves company Space kgId on connections and normalizes null/missing kgId to empty string", () => {
    const companyConn = BittensorDiscordConnectionSchema.parse({
      id: "conn-118",
      netuid: 118,
      status: "active",
      agentId: "agent-sn118-org",
      kgId: "app_subnet-f9fe90_u1",
    })
    expect(companyConn.kgId).toBe("app_subnet-f9fe90_u1")

    const nullKgConn = BittensorDiscordConnectionSchema.parse({
      id: "conn-119",
      netuid: 119,
      status: "active",
      agentId: "main",
      kgId: null,
    })
    expect(nullKgConn.kgId).toBe("")

    const startInput: StartBittensorDiscordChallengeInput = {
      netuid: 118,
      agentId: "agent-sn118-org",
      kgId: "app_subnet-f9fe90_u1",
    }
    const updateInput: UpdateBittensorDiscordInput = {
      agentId: "agent-sn118-org",
      kgId: "app_subnet-f9fe90_u1",
    }
    expect(startInput.kgId).toBe("app_subnet-f9fe90_u1")
    expect(updateInput.kgId).toBe("app_subnet-f9fe90_u1")
  })
})
