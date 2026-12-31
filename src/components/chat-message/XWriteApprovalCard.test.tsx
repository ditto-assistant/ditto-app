/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import * as recipesApi from "@/api/recipes"
import * as authHooks from "@/hooks/useAuth"
import type { XLocalStatus } from "@/lib/xLocalAuth"
import {
  parseXWriteProposal,
  type XWriteBridgeAdapter,
  type XWriteProposal,
} from "@/lib/xWriteClient"
import { XWriteApprovalCard } from "./XWriteApprovalCard"

vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => true }))
const browserMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/dockedBrowserState", () => ({
  dockedBrowserOpen: () => false,
  openDockedBrowser: browserMock,
}))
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

  it("lets a reply above 280 characters go out as an X Premium long post", async () => {
    const executeSpy = vi.fn(async () => ({
      ok: true as const,
      value: { action: "reply_post" as const, postId: "777000222" },
    }))
    const text = "a".repeat(431)
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "123456789",
          text,
        })}
        toolCallId="tc-ui-1"
        executeOptions={{
          adapter: { getStatus: async () => makeStatus(), execute: executeSpy },
        }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => {},
        }}
      />
    ))
    const button = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(button.disabled).toBe(false))
    expect(button.textContent).toBe("Reply")
    expect(screen.getByTestId("x-write-char-count").textContent).toBe(
      "431 / 25000"
    )
    expect(screen.getByTestId("x-write-long-post-notice")).toBeTruthy()

    const textarea = screen.getByTestId("x-write-draft-textarea")
    fireEvent.input(textarea, { target: { value: "a".repeat(25_001) } })
    flush()
    expect(button.disabled).toBe(true)
    expect(screen.queryByTestId("x-write-long-post-notice")).toBeNull()

    fireEvent.input(textarea, { target: { value: "a".repeat(280) } })
    flush()
    expect(screen.queryByTestId("x-write-long-post-notice")).toBeNull()
    expect(screen.getByTestId("x-write-char-count").textContent).toBe(
      "280 / 280"
    )

    fireEvent.input(textarea, { target: { value: text } })
    flush()
    fireEvent.click(button)
    await waitFor(() =>
      expect(executeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: "reply_post", text })
      )
    )
  })

  it("keeps the DM limit from the proposal", async () => {
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          toolName: "x_send_dm",
          action: "send_dm",
          recipientHandle: "@someone",
          text: "a".repeat(10_001),
          maxLength: 10_000,
        })}
        toolCallId="tc-ui-1"
        executeOptions={{
          adapter: { getStatus: async () => makeStatus(), execute: vi.fn() },
        }}
        persistence={{ loadStatus: async () => "pending" }}
      />
    ))
    await screen.findByText(/@founder/)
    expect(
      (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(screen.queryByTestId("x-write-long-post-notice")).toBeNull()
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
      senderAccountId: "424242",
      proposalId: "prop-ui-1",
      action: "create_post",
      text: "Final user-edited tweet!",
    })
    await waitFor(() =>
      expect(saveStatus).toHaveBeenCalledWith(
        "tc-ui-1",
        expect.objectContaining({
          status: "applied",
          outcome: "posted",
          postId: "777000111",
          postUrl: "https://x.com/i/web/status/777000111",
        })
      )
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
    await waitFor(() =>
      expect(outcomeMock).toHaveBeenCalledWith(
        "failed",
        expect.stringContaining("Send X DM")
      )
    )

    fireEvent.click(screen.getByTestId("x-write-cancel-button"))
    flush()
    await waitFor(() =>
      expect(outcomeMock).toHaveBeenCalledWith(
        "dismissed",
        expect.stringContaining("Send X DM")
      )
    )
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

  it("persists posted status and reply URL before reporting approved outcome for x_reply_post", async () => {
    const events: string[] = []
    const saveStatus = vi.fn(async (_id, decision) => {
      events.push(`save:${decision.status}:${decision.outcome ?? ""}`)
    })
    outcomeMock.mockImplementation((decision: string) => {
      events.push(`outcome:${decision}`)
    })
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(async () => ({
        ok: true as const,
        value: {
          action: "reply_post" as const,
          postId: "1900123456789012345",
          targetPostId: "189900112233",
          postUrl: "https://x.com/i/web/status/1900123456789012345",
        },
      })),
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-reply-ok",
          toolCallId: "tc-x-reply-ok",
          idempotencyKey: "x:0123456789abcdef0123456789abcdef",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          targetPostUrl: "https://x.com/i/web/status/189900112233",
          text: "Thanks for sharing!",
        })}
        toolCallId="tc-x-reply-ok"
        executeOptions={{ adapter }}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))
    expect(saveStatus).toHaveBeenCalledWith(
      "tc-x-reply-ok",
      expect.objectContaining({
        status: "applied",
        outcome: "posted",
        postId: "1900123456789012345",
        postUrl: "https://x.com/i/web/status/1900123456789012345",
        targetPostId: "189900112233",
        idempotencyKey: "x:0123456789abcdef0123456789abcdef",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("approved", "Reply on X")
    expect(events).toEqual([
      "save:applying:executing",
      "save:applied:posted",
      "outcome:approved",
    ])
  })

  it("persists exact error text on x_reply_post failure and unknown with no retry on timeout", async () => {
    // 1. Explicit failure persists exact error and reports failed outcome.
    const failSave = vi.fn(async () => undefined)
    const exactErr = "X rejected the request: Reply restricted by author."
    const failAdapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: { proposalId, executed: false, outcome: "pending" },
      }),
      execute: vi.fn(async () => ({
        ok: false as const,
        code: "x_api_error",
        message: exactErr,
      })),
    }

    const r1 = render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-reply-fail",
          toolCallId: "tc-x-reply-fail",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Reply failing cleanly",
        })}
        toolCallId="tc-x-reply-fail"
        executeOptions={{ adapter: failAdapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: failSave,
        }}
      />
    ))

    const btn1 = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(btn1.disabled).toBe(false))
    fireEvent.click(btn1)

    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))
    expect(failSave).toHaveBeenCalledWith(
      "tc-x-reply-fail",
      expect.objectContaining({
        status: "failed",
        outcome: "failed",
        error: exactErr,
        errorCode: "x_api_error",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("failed", "Reply on X")
    r1.unmount()
    outcomeMock.mockReset()

    // 2. Network timeout (x_api_error with uncertain ledger entry) persists unknown and never retries.
    const timeoutSave = vi.fn(async () => undefined)
    const timeoutErr =
      "Could not reach X from this computer or confirm whether the action completed. Check X before retrying."
    const timeoutExec = vi.fn(async () => ({
      ok: false as const,
      code: "x_api_error",
      message: timeoutErr,
    }))
    let dispatchedUncertain = false
    const timeoutAdapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: {
          proposalId,
          executed: false,
          outcome: dispatchedUncertain ? "uncertain" : "pending",
        },
      }),
      execute: async () => {
        dispatchedUncertain = true
        return timeoutExec()
      },
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-reply-timeout",
          toolCallId: "tc-x-reply-timeout",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Reply timing out",
        })}
        toolCallId="tc-x-reply-timeout"
        executeOptions={{ adapter: timeoutAdapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: timeoutSave,
        }}
      />
    ))

    const btn2 = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(btn2.disabled).toBe(false))
    fireEvent.click(btn2)

    await waitFor(() =>
      expect(screen.getByTestId("x-write-uncertain-outcome")).toBeTruthy()
    )
    expect(timeoutExec).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("x-write-approve-button")).toBeNull()
    expect(timeoutSave).toHaveBeenCalledWith(
      "tc-x-reply-timeout",
      expect.objectContaining({
        status: "failed",
        outcome: "unknown",
        error: timeoutErr,
        errorCode: "outcome_uncertain",
      })
    )
    expect(outcomeMock).toHaveBeenCalledWith("unknown", "Reply on X")
  })

  it("blocks duplicate x_reply_post execution when another card is already executing", async () => {
    const executeSpy = vi.fn()
    const saveStatus = vi.fn(async () => ({
      conflict: true,
      status: "applying",
      conflictCardId: "tc-x-first",
    }))
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-dup-2",
          toolCallId: "tc-x-dup-2",
          idempotencyKey: "x:aaaa1111bbbb2222cccc3333dddd4444",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Duplicate reply",
        })}
        toolCallId="tc-x-dup-2"
        executeOptions={{ adapter }}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "already executing"
      )
    )
    expect(executeSpy).not.toHaveBeenCalled()
    expect(outcomeMock).not.toHaveBeenCalled()
  })

  it("restores pending when a claim conflict returns pending or retryable failed status", async () => {
    const saveStatus = vi.fn(async () => ({
      conflict: true,
      status: "pending",
    }))
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: vi.fn(),
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-conflict-pending",
          toolCallId: "tc-x-conflict-pending",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Retryable conflict",
        })}
        toolCallId="tc-x-conflict-pending"
        executeOptions={{ adapter }}
        persistence={{ loadStatus: async () => "pending", saveStatus }}
      />
    ))

    const approveBtn = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    fireEvent.click(approveBtn)

    await waitFor(() => expect(saveStatus).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(approveBtn.disabled).toBe(false))
    expect(screen.queryByTestId("x-write-error")).toBeNull()
  })

  it("recovers an abandoned applying claim safely after reconciling with the desktop ledger", async () => {
    let serverStatus: "applying" | "pending" = "applying"
    const saveStatus = vi.fn(
      async (_id, decision: { status: string; releaseApplying?: boolean }) => {
        if (decision.releaseApplying && decision.status === "pending") {
          serverStatus = "pending"
          return { status: "pending" }
        }
        return { status: decision.status }
      }
    )
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: { proposalId, executed: false, outcome: "pending" },
      }),
      execute: vi.fn(),
    }

    const r1 = render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-stale-abandoned",
          toolCallId: "tc-x-stale-abandoned",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Abandoned applying claim",
        })}
        toolCallId="tc-x-stale-abandoned"
        executeOptions={{ adapter }}
        staleApplyingRecoveryMs={15}
        pollIntervalMs={20}
        persistence={{
          loadStatus: async () => serverStatus,
          saveStatus,
        }}
      />
    ))

    await waitFor(() =>
      expect(saveStatus).toHaveBeenCalledWith(
        "tc-x-stale-abandoned",
        expect.objectContaining({ status: "pending", releaseApplying: true })
      )
    )
    const btn = screen.getByTestId(
      "x-write-approve-button"
    ) as HTMLButtonElement
    await waitFor(() => expect(btn.disabled).toBe(false))
    r1.unmount()

    // When the desktop ledger reports uncertain, stale recovery marks uncertain instead of re-arming.
    let ledgerOutcome: "pending" | "uncertain" = "pending"
    const uncertainSave = vi.fn(async () => ({
      status: "failed",
      outcome: "unknown",
    }))
    const uncertainAdapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      getProposalStatus: async (proposalId) => ({
        ok: true,
        status: { proposalId, executed: false, outcome: ledgerOutcome },
      }),
      execute: vi.fn(),
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-x-stale-uncertain",
          toolCallId: "tc-x-stale-uncertain",
          toolName: "x_reply_post",
          action: "reply_post",
          targetPostId: "189900112233",
          text: "Uncertain applying claim",
        })}
        toolCallId="tc-x-stale-uncertain"
        executeOptions={{ adapter: uncertainAdapter }}
        staleApplyingRecoveryMs={15}
        pollIntervalMs={20}
        persistence={{
          loadStatus: async () => {
            ledgerOutcome = "uncertain"
            return "applying"
          },
          saveStatus: uncertainSave,
        }}
      />
    ))

    await waitFor(() =>
      expect(screen.getByTestId("x-write-uncertain-outcome")).toBeTruthy()
    )
    expect(screen.queryByTestId("x-write-approve-button")).toBeNull()
    expect(uncertainSave).toHaveBeenCalledWith(
      "tc-x-stale-uncertain",
      expect.objectContaining({ status: "failed", outcome: "unknown" })
    )
  })

  it("keeps approval disabled when submitting and backend status read fails with no ledger entry", async () => {
    const authSpy = vi.spyOn(authHooks, "useAuth").mockReturnValue({
      user: () => ({ uid: "user-submitting-1" }),
    } as unknown as ReturnType<typeof authHooks.useAuth>)
    let statusCalls = 0
    const getStatusSpy = vi
      .spyOn(recipesApi, "getChatCardStatus")
      .mockImplementation(async () => {
        statusCalls += 1
        if (statusCalls === 1) {
          return {
            ok: {
              status: "applying",
            } as recipesApi.ChatCardStatusRead,
          }
        }
        return { err: new Error("temporary network error") }
      })
    try {
      const adapter: XWriteBridgeAdapter = {
        getStatus: async () => makeStatus(),
        getProposalStatus: async () => ({
          ok: false,
          code: "not_connected",
          message: "unavailable",
        }),
        execute: vi.fn(),
      }
      render(() => (
        <XWriteApprovalCard
          proposal={fixture({
            proposalId: "prop-x-read-fail",
            toolCallId: "tc-x-read-fail",
            toolName: "x_reply_post",
            action: "reply_post",
            targetPostId: "189900112233",
            text: "Submitting read failure",
          })}
          toolCallId="tc-x-read-fail"
          executeOptions={{ adapter }}
          pollIntervalMs={20}
          staleApplyingRecoveryMs={60_000}
        />
      ))

      await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(2))
      const approveBtn = screen.getByTestId(
        "x-write-approve-button"
      ) as HTMLButtonElement
      expect(approveBtn.disabled).toBe(true)
    } finally {
      getStatusSpy.mockRestore()
      authSpy.mockRestore()
    }
  })

  it("preselects the requested sender and submits the account chosen on this reply", async () => {
    const status = makeStatus()
    const accounts = [
      { ...status.account!, policy: status.policy },
      { id: "222", username: "team", name: "Team", policy: status.policy },
    ]
    const execute = vi.fn(async () => ({
      ok: true as const,
      value: { action: "reply_post" as const, postId: "777" },
    }))
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => ({ ...status, accounts }),
      execute,
    }
    const proposal = fixture({
      action: "reply_post",
      toolName: "x_reply_post",
      targetPostId: "123456",
      targetAccount: "@Team",
    })
    render(() => (
      <XWriteApprovalCard
        proposal={proposal}
        executeOptions={{ adapter }}
        persistence={{
          loadStatus: async () => "pending",
          saveStatus: async () => {},
        }}
      />
    ))
    const picker = await screen.findByRole("combobox")
    expect((picker as HTMLSelectElement).value).toBe("222")
    fireEvent.change(picker, { target: { value: "424242" } })
    flush()
    fireEvent.click(screen.getByTestId("x-write-approve-button"))
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          senderAccountId: "424242",
          targetPostId: "123456",
        })
      )
    )
  })

  it.each([false, true])(
    "offers a user-initiated composer for explicit reply 404s (restored %s)",
    async (restored) => {
      vi.stubGlobal("dittoDesktop", {
        localBrowser: {
          dockOpen: vi.fn(),
          dockStatus: async () => ({ ok: true, value: { dockEnabled: true } }),
        },
      })
      browserMock.mockClear()
      const message = restored
        ? "X rejected the request: HTTP 404"
        : "X rejected the request: HTTP 404 [POST api.x.com/graphql CreateTweet, attempt 1, JSON, X code 34]"
      const execute = vi.fn(async () => ({
        ok: false as const,
        code: "x_api_error",
        message,
      }))
      const adapter: XWriteBridgeAdapter = {
        getCapabilities: async () => ({
          ok: true,
          capabilities: {
            browserReplySupported: true,
            encryptedDmSupported: false,
          },
        }),
        getStatus: async () => makeStatus(),
        execute,
        getProposalStatus: async (proposalId) => ({
          ok: true,
          status: { proposalId, executed: false, outcome: "pending" },
        }),
      }
      const proposal = fixture({
        action: "reply_post",
        toolName: "x_reply_post",
        targetPostId: "2130000000000000001",
      })
      render(() => (
        <XWriteApprovalCard
          proposal={restored ? { ...proposal, status: "failed" } : proposal}
          executeOptions={{ adapter }}
          persistence={{
            loadStatus: async () =>
              restored
                ? {
                    status: "failed",
                    outcome: "failed",
                    errorCode: "x_api_error",
                    error: message,
                  }
                : "pending",
            saveStatus: async () => {},
          }}
        />
      ))
      if (!restored) {
        const btn = screen.getByTestId(
          "x-write-approve-button"
        ) as HTMLButtonElement
        await waitFor(() => expect(btn.disabled).toBe(false))
        expect(screen.queryByText("Finish on X")).toBeNull()
        fireEvent.click(btn)
      }
      const link = await screen.findByRole("link", { name: "Finish on X" })
      expect(screen.getByText(/Ditto Browser will switch/)).toBeTruthy()
      const edited = "a & b + c? #idea 🚀"
      fireEvent.input(screen.getByTestId("x-write-draft-textarea"), {
        target: { value: edited },
      })
      flush()
      const url = new URL((link as HTMLAnchorElement).href)
      expect(url.origin + url.pathname).toBe("https://x.com/intent/post")
      expect(url.searchParams.get("text")).toBe(edited)
      expect(url.searchParams.get("in_reply_to")).toBe("2130000000000000001")
      expect(browserMock).not.toHaveBeenCalled()
      fireEvent.click(
        screen.getByRole("button", { name: "Open in Ditto Browser" })
      )
      await waitFor(() => expect(browserMock).toHaveBeenCalledWith(url.href))
      vi.unstubAllGlobals()
      expect(execute).toHaveBeenCalledTimes(restored ? 0 : 1)
    }
  )
})
