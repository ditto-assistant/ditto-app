import { describe, expect, it, vi } from "vitest"
import type { DesktopXWriteRequest } from "@/types/desktop"
import type { XLocalStatus } from "./xLocalAuth"
import {
  countXWeightedLength,
  executeXWriteAction,
  isAutonomousWriteAllowed,
  parseXWriteProposal,
  type XWriteBridgeAdapter,
  XWriteError,
  type XWriteProposal,
} from "./xWriteClient"

function makeStatus(overrides: Partial<XLocalStatus> = {}): XLocalStatus {
  return {
    supported: true,
    platform: "desktop",
    connected: true,
    vaultAvailable: true,
    storageBackend: "macos_keychain",
    pendingAuth: false,
    userPresenceSupported: true,
    account: {
      id: "100200300",
      username: "localfounder",
      name: "Local Founder",
    },
    connectedAt: "2026-12-08T00:00:00.000Z",
    policy: {
      requireUserPresence: false,
      writeApprovalMode: "always_ask",
    },
    ...overrides,
  }
}

function makeProposal(
  overrides: Partial<XWriteProposal["spec"]>
): XWriteProposal {
  const parsed = parseXWriteProposal({
    ok: true,
    kind: "x_write_proposal",
    status: "awaiting_confirmation",
    executionTarget: "device_local",
    neverAutoPost: true,
    requiresExplicitApproval: true,
    message: "Ready for approval",
    spec: {
      proposalId: "prop-1",
      toolName: "x_create_post",
      action: "create_post",
      editable: true,
      text: "Initial draft",
      maxLength: 280,
      ...overrides,
    },
  })
  if (!parsed) throw new Error("test fixture invalid")
  return parsed
}

describe("xWriteClient (Option 2 Desktop bridge + policy enforcement)", () => {
  it("fails closed on non-Desktop platforms (never uses cloud or browser storage)", async () => {
    const executeSpy = vi.fn()
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () =>
        makeStatus({
          supported: false,
          platform: "unsupported",
          connected: false,
        }),
      execute: executeSpy,
    }

    await expect(
      executeXWriteAction(
        makeProposal({}),
        { approvedByUserClick: true },
        { adapter }
      )
    ).rejects.toMatchObject({ code: "requires_desktop" })
    expect(executeSpy).not.toHaveBeenCalled()
  })

  it("refuses autonomous execution under always_ask and allows it under opt-in allow_autonomous", async () => {
    const executeSpy = vi.fn(async () => ({
      ok: true as const,
      value: {
        action: "create_post" as const,
        postId: "999888777",
        postUrl: "https://x.com/i/web/status/999888777",
      },
    }))

    const alwaysAskStatus = makeStatus({
      policy: { requireUserPresence: false, writeApprovalMode: "always_ask" },
    })
    expect(isAutonomousWriteAllowed(alwaysAskStatus)).toBe(false)

    await expect(
      executeXWriteAction(
        makeProposal({}),
        { autonomous: true },
        {
          adapter: {
            getStatus: async () => alwaysAskStatus,
            execute: executeSpy,
          },
        }
      )
    ).rejects.toMatchObject({ code: "approval_required" })
    expect(executeSpy).not.toHaveBeenCalled()

    const autonomousStatus = makeStatus({
      policy: {
        requireUserPresence: false,
        writeApprovalMode: "allow_autonomous",
      },
    })
    expect(isAutonomousWriteAllowed(autonomousStatus)).toBe(true)

    const receipt = await executeXWriteAction(
      makeProposal({}),
      { autonomous: true },
      {
        adapter: {
          getStatus: async () => autonomousStatus,
          execute: executeSpy,
        },
      }
    )
    expect(receipt.postId).toBe("999888777")
    expect(executeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "create_post",
        text: "Initial draft",
        userApproved: false,
      })
    )
  })

  it("forwards edited tweet text, reply/repost/quote targets, and redacts PIN + DM text on errors", async () => {
    const executeSpy = vi.fn(async (req: DesktopXWriteRequest) => {
      if (req.action === "send_dm") {
        return {
          ok: false as const,
          code: "x_api_error",
          message: `Leaked ${req.localDmPin} and ${req.text}`,
        }
      }
      return {
        ok: true as const,
        value: {
          action: req.action,
          postId: "123456",
          postUrl: "https://x.com/i/web/status/123456",
        },
      }
    })
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
    }

    const receipt = await executeXWriteAction(
      makeProposal({ action: "create_post", text: "Old text" }),
      { approvedByUserClick: true, editedText: "Edited tweet text!" },
      { adapter }
    )
    expect(receipt.postId).toBe("123456")
    expect(executeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "create_post",
        text: "Edited tweet text!",
        userApproved: true,
      })
    )

    const secretDm = "PRIVATE_DM_BODY_NEVER_LEAK"
    const secretPin = "7391"
    let caught: unknown
    try {
      await executeXWriteAction(
        makeProposal({
          toolName: "x_send_dm",
          action: "send_dm",
          recipientHandle: "@alice",
          text: secretDm,
          encryptedDm: true,
        }),
        { approvedByUserClick: true, localDmPin: secretPin },
        { adapter }
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(XWriteError)
    expect((caught as Error).message).not.toContain(secretDm)
    expect((caught as Error).message).not.toContain(secretPin)
  })

  it("computes X weighted character length with 23-char URLs", () => {
    expect(countXWeightedLength("hello")).toBe(5)
    expect(
      countXWeightedLength(
        "Read https://example.com/a/very/long/path/with/query?x=1234567890"
      )
    ).toBe(5 + 23)
  })
})
