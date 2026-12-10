/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { XLocalStatus } from "@/lib/xLocalAuth"
import {
  parseXWriteProposal,
  type XWriteBridgeAdapter,
  type XWriteProposal,
} from "@/lib/xWriteClient"
import { XWriteApprovalCard } from "./XWriteApprovalCard"

const outcomeMock = vi.hoisted(() => vi.fn())
vi.mock("./cardOutcome", () => ({
  useCardOutcome: () => outcomeMock,
}))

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
      id: "424242",
      username: "founder",
      name: "Founder",
    },
    connectedAt: "2026-12-08T00:00:00.000Z",
    policy: {
      requireUserPresence: false,
      writeApprovalMode: "always_ask",
    },
    ...overrides,
  }
}

function fixture(
  overrides: Partial<XWriteProposal["spec"]>,
  envelopeOverrides: Partial<Omit<XWriteProposal, "spec">> = {}
): XWriteProposal {
  const parsed = parseXWriteProposal({
    ok: true,
    kind: "x_write_proposal",
    status: "awaiting_confirmation",
    executionTarget: "device_local",
    neverAutoPost: true,
    requiresExplicitApproval: true,
    message: "Draft ready",
    ...envelopeOverrides,
    spec: {
      proposalId: "prop-ui-1",
      toolCallId: "tc-ui-1",
      toolName: "x_create_post",
      action: "create_post",
      editable: true,
      text: "Draft tweet before edit",
      maxLength: 280,
      ...overrides,
    },
  })
  if (!parsed) throw new Error("invalid fixture")
  return parsed
}

describe("XWriteApprovalCard", () => {
  beforeEach(() => {
    outcomeMock.mockReset()
  })

  it("renders editable tweet draft card, sends edited text with proposalId, persists applied status, and blocks re-execution on remount", async () => {
    const executedIds = new Set<string>()
    const saveStatus = vi.fn(async () => {})
    const executeSpy = vi.fn(async (req: { proposalId?: string }) => {
      if (req.proposalId && executedIds.has(req.proposalId)) {
        return {
          ok: false as const,
          code: "already_executed",
          message: "Already sent",
        }
      }
      if (req.proposalId) executedIds.add(req.proposalId)
      return {
        ok: true as const,
        value: {
          action: "create_post" as const,
          postId: "777000111",
          postUrl: "https://x.com/i/web/status/777000111",
        },
      }
    })
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: {
          proposalId,
          executed: executedIds.has(proposalId),
          ...(executedIds.has(proposalId)
            ? {
                receipt: {
                  action: "create_post" as const,
                  postId: "777000111",
                  postUrl: "https://x.com/i/web/status/777000111",
                },
              }
            : {}),
        },
      }),
    }

    const firstRender = render(() => (
      <XWriteApprovalCard
        proposal={fixture({})}
        toolCallId="tc-ui-1"
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus,
        }}
      />
    ))

    await waitFor(() =>
      expect(
        (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    // Never auto-posts on render
    expect(executeSpy).not.toHaveBeenCalled()
    expect(screen.getByText(/@founder/)).toBeTruthy()

    const textarea = screen.getByTestId(
      "x-write-draft-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("Draft tweet before edit")
    expect(textarea.readOnly).toBe(false)

    fireEvent.input(textarea, {
      target: { value: "Final user-edited tweet!" },
    })
    flush()
    expect(screen.getByTestId("x-write-char-count").textContent).toBe(
      "24 / 280"
    )

    fireEvent.click(screen.getByTestId("x-write-approve-button"))
    flush()

    await waitFor(() => expect(executeSpy).toHaveBeenCalledTimes(1))
    expect(executeSpy).toHaveBeenCalledWith({
      proposalId: "prop-ui-1",
      action: "create_post",
      text: "Final user-edited tweet!",
    })
    await waitFor(() =>
      expect(saveStatus).toHaveBeenCalledWith("tc-ui-1", {
        status: "applied",
        postId: "777000111",
      })
    )
    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))

    // Remounting the same proposal must NOT re-arm the Post button
    firstRender.unmount()
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({})}
        toolCallId="tc-ui-1"
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "applied",
          saveStatus,
        }}
      />
    ))

    await waitFor(() =>
      expect(screen.queryByTestId("x-write-approve-button")).toBeNull()
    )
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })

  it("labels a twid-fallback account as an account ID, never @id:<n>", async () => {
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () =>
        makeStatus({
          account: {
            id: "123456789",
            username: "id:123456789",
            name: "X account",
          },
        }),
      execute: vi.fn(),
    }
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({ proposalId: "prop-id-label-1" })}
        executeOptions={{ adapter }}
      />
    ))
    await waitFor(() =>
      expect(screen.getByText(/X account ID 123456789/)).toBeTruthy()
    )
    expect(screen.queryByText(/@id:123456789/)).toBeNull()
  })

  it("blocks approval for unuploaded media attachments, makes non-editable drafts read-only, and shows exact Post ID", async () => {
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(),
    }

    const r1 = render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-media-1",
          action: "reply_post",
          toolName: "x_reply_post",
          editable: false,
          targetPostId: "189900112233",
          targetPostUrl: "https://x.com/i/web/status/189900112233",
          targetAuthor: "@spoofed",
          mediaAttachments: [
            {
              name: "launch.png",
              mimeType: "image/png",
              sizeBytes: 2048,
              altText: "Product screenshot",
            },
          ],
        })}
        executeOptions={{ adapter }}
      />
    ))

    await waitFor(() =>
      expect(screen.getByTestId("x-write-unuploaded-media-notice")).toBeTruthy()
    )
    // Shows exact Post ID rather than untrusted author label
    expect(screen.getByTestId("x-write-target-post").textContent).toContain(
      "Post #189900112233"
    )
    expect(screen.getByTestId("x-write-target-post").textContent).not.toContain(
      "@spoofed"
    )
    // Non-editable textarea is strictly readOnly
    const textarea = screen.getByTestId(
      "x-write-draft-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.readOnly).toBe(true)
    // Approve button stays disabled while unuploaded media is attached
    expect(
      (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    r1.unmount()
  })

  it("disables posting when Desktop local X session is disconnected and shows Touch ID badge when enabled", async () => {
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () =>
        makeStatus({
          connected: false,
          account: null,
          policy: {
            requireUserPresence: true,
            writeApprovalMode: "always_ask",
          },
        }),
      execute: vi.fn(),
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({ proposalId: "prop-disc-1" })}
        executeOptions={{ adapter }}
      />
    ))

    await waitFor(() =>
      expect(
        screen.getByText(/Connect your X account in Settings/i)
      ).toBeTruthy()
    )
    expect(
      (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(screen.getByText(/Touch ID/i)).toBeTruthy()
  })

  it("hides PIN input and blocks Send when encrypted DM executor is unavailable, and supports PIN flow when available without leaking secrets", async () => {
    // 1. Default Desktop build without encrypted DM executor: no PIN input, Send disabled, Open X Messages shown
    const unsupportedAdapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(),
      getCapabilities: async () => ({
        ok: true,
        capabilities: { encryptedDmSupported: false },
      }),
    }

    const r1 = render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-dm-unsup",
          toolName: "x_send_dm",
          action: "send_dm",
          recipientHandle: "@alice",
          text: "Secret encrypted text",
          encryptedDm: true,
        })}
        executeOptions={{ adapter: unsupportedAdapter }}
      />
    ))

    await waitFor(() =>
      expect(screen.getByTestId("x-dm-encrypted-unsupported")).toBeTruthy()
    )
    expect(screen.queryByTestId("x-dm-pin-input")).toBeNull()
    expect(
      (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    r1.unmount()

    // 2. When encrypted DM executor is available: PIN input appears, clears on submit, never leaks DM/PIN
    const executeSpy = vi.fn(async () => ({
      ok: false as const,
      code: "x_dm_encrypted_protocol_required",
      message: "Encrypted DM session required.",
    }))
    const supportedAdapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
      getCapabilities: async () => ({
        ok: true,
        capabilities: { encryptedDmSupported: true },
      }),
    }

    const secretDM = "PRIVATE_DM_NEVER_LEAVE_DEVICE"
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-dm-sup",
          toolName: "x_send_dm",
          action: "send_dm",
          recipientHandle: "@alice",
          text: secretDM,
          encryptedDm: true,
        })}
        executeOptions={{ adapter: supportedAdapter }}
      />
    ))

    const pinInput = (await screen.findByTestId(
      "x-dm-pin-input"
    )) as HTMLInputElement
    const approveBtn = () =>
      screen.getByTestId("x-write-approve-button") as HTMLButtonElement

    await waitFor(() => expect(approveBtn().disabled).toBe(true))

    fireEvent.input(pinInput, { target: { value: "4829" } })
    flush()
    await waitFor(() => expect(approveBtn().disabled).toBe(false))

    fireEvent.click(approveBtn())
    flush()

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/Encrypted DM/i)
    )
    expect(pinInput.value).toBe("")

    fireEvent.click(screen.getByTestId("x-write-cancel-button"))
    flush()
    expect(outcomeMock).toHaveBeenCalledTimes(1)
    const reported = JSON.stringify(outcomeMock.mock.calls)
    expect(reported).not.toContain(secretDM)
    expect(reported).not.toContain("4829")
  })

  it("keeps approval disabled while async settlement check is pending and settles superseded/executed proposals", async () => {
    let resolveLedger!: (val: {
      ok: true
      status: { proposalId: string; executed: boolean }
    }) => void
    const deferredLedger = new Promise<{
      ok: true
      status: { proposalId: string; executed: boolean }
    }>((resolve) => {
      resolveLedger = resolve
    })

    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(),
      getProposalStatus: () => deferredLedger,
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({ proposalId: "prop-deferred-1" })}
        toolCallId="tc-deferred-1"
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: vi.fn(async () => {}),
        }}
      />
    ))

    // While ledger settlement is still resolving, approve button must stay disabled
    const btn = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    expect(btn.disabled).toBe(true)

    resolveLedger({
      ok: true,
      status: { proposalId: "prop-deferred-1", executed: true },
    })

    await waitFor(() =>
      expect(screen.queryByTestId("x-write-approve-button")).toBeNull()
    )
  })

  it("surfaces uncertain ledger outcome as Outcome unknown without claiming Sent or persisting applied", async () => {
    const saveStatus = vi.fn(async () => {})
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(async () => ({
        ok: false as const,
        code: "outcome_uncertain",
        message: "Outcome could not be confirmed.",
      })),
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: {
          proposalId,
          executed: false,
          outcome: "uncertain",
        },
      }),
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({ proposalId: "prop-uncertain-ui" })}
        toolCallId="tc-uncertain-ui"
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus,
        }}
      />
    ))

    await waitFor(() =>
      expect(screen.getByTestId("x-write-uncertain-outcome")).toBeTruthy()
    )
    expect(screen.queryByTestId("x-write-approve-button")).toBeNull()
    expect(screen.queryByText(/Sent from this device/i)).toBeNull()
    expect(saveStatus).not.toHaveBeenCalled()
  })
})
