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

function fixture(overrides: Partial<XWriteProposal["spec"]>): XWriteProposal {
  const parsed = parseXWriteProposal({
    ok: true,
    kind: "x_write_proposal",
    status: "awaiting_confirmation",
    executionTarget: "device_local",
    neverAutoPost: true,
    requiresExplicitApproval: true,
    message: "Draft ready",
    spec: {
      proposalId: "prop-ui-1",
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

  it("renders editable tweet draft card, never auto-posts, and sends edited text via Desktop IPC on click", async () => {
    const executeSpy = vi.fn(async () => ({
      ok: true as const,
      value: {
        action: "create_post" as const,
        postId: "777000111",
        postUrl: "https://x.com/i/web/status/777000111",
      },
    }))
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
    }

    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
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
      expect(
        (screen.getByTestId("x-write-approve-button") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    // Never auto-posts on render
    expect(executeSpy).not.toHaveBeenCalled()
    expect(screen.getByText("launch.png")).toBeTruthy()
    expect(screen.getByText(/@founder/)).toBeTruthy()

    const textarea = screen.getByTestId(
      "x-write-draft-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("Draft tweet before edit")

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
    expect(executeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "create_post",
        text: "Final user-edited tweet!",
        userApproved: true,
      })
    )

    await waitFor(() => expect(outcomeMock).toHaveBeenCalledTimes(1))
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
      <XWriteApprovalCard proposal={fixture({})} executeOptions={{ adapter }} />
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

  it("shows exact DM target, local-only PIN input for encrypted DM, and never reports DM text or PIN to cloud", async () => {
    const executeSpy = vi.fn(async () => ({
      ok: false as const,
      code: "x_dm_encrypted_protocol_required",
      message:
        "X's encrypted DM protocol requires X's end-to-end encrypted session with your PIN.",
    }))
    const adapter: XWriteBridgeAdapter = {
      getStatus: async () => makeStatus(),
      execute: executeSpy,
    }

    const secretDM = "PRIVATE_DM_NEVER_LEAVE_DEVICE"
    render(() => (
      <XWriteApprovalCard
        proposal={fixture({
          proposalId: "prop-dm-1",
          toolName: "x_send_dm",
          action: "send_dm",
          recipientHandle: "@alice",
          text: secretDM,
          encryptedDm: true,
        })}
        executeOptions={{ adapter }}
      />
    ))

    expect(screen.getByText(/@alice/)).toBeTruthy()
    const pinInput = screen.getByTestId("x-dm-pin-input") as HTMLInputElement
    const approveBtn = () =>
      screen.getByTestId("x-write-approve-button") as HTMLButtonElement

    await waitFor(() => expect(approveBtn().disabled).toBe(true))

    fireEvent.input(pinInput, { target: { value: "4829" } })
    flush()
    await waitFor(() => expect(approveBtn().disabled).toBe(false))

    fireEvent.click(approveBtn())
    flush()

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/encrypted DM/i)
    )
    // PIN input cleared immediately after submit
    expect(pinInput.value).toBe("")

    fireEvent.click(screen.getByTestId("x-write-cancel-button"))
    flush()
    expect(outcomeMock).toHaveBeenCalledTimes(1)
    const reported = JSON.stringify(outcomeMock.mock.calls)
    expect(reported).not.toContain(secretDM)
    expect(reported).not.toContain("4829")
  })
})
