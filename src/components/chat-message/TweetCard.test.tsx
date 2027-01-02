import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { FLAG_TWEET_CARD } from "@/api/features"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import { settleUnownedTweetDrafts } from "@/lib/tweetDrafts"
import {
  containsSensitiveToken,
  type TweetDraftCardProposal,
} from "@/lib/tweetCardState"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"
import { TweetCard, TweetDraftCard } from "./TweetCard"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | undefined,
  flags: { tweet_card: true } as Record<string, boolean>,
  openExternal: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: api.get }
})
vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: api.approve,
    rejectToolApproval: api.reject,
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => api.user() }),
}))
vi.mock("@/hooks/useFeatures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFeatures")>()),
  useCachedFeature: (key: string) => () => Boolean(api.flags[key]),
  useFeature: (key: string) => () => Boolean(api.flags[key]),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({
  isDesktopApp: () => true,
  isNativePlatform: () => false,
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function makeProposal(
  toolName = "x_create_post",
  args: Record<string, unknown> = { text: "Draft post" }
): ToolApprovalProposal {
  return parseToolApprovalProposal({
    kind: "tool_approval_proposal",
    approvalId: "approval-tweet-1",
    spec: {
      approvalId: "approval-tweet-1",
      toolName,
      arguments: args,
      expiresAt: future(),
      alwaysAllowKey: "must-never-appear",
    },
  }) as ToolApprovalProposal
}

function renderApprovalCard(proposal: ToolApprovalProposal) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>
        <ToolApprovalCard proposal={proposal} />
      </Loading>
    </QueryClientProvider>
  ))
}

describe("TweetCard", () => {
  beforeEach(() => {
    api.get.mockReset()
    api.approve.mockReset()
    api.reject.mockReset()
    api.openExternal.mockReset()
    api.openExternal.mockResolvedValue({ ok: true })
    api.flags = { [FLAG_TWEET_CARD]: true }
    ;(window as unknown as Record<string, unknown>).dittoDesktop = {
      openExternal: api.openExternal,
    }
    clearHydratedChatCardStates()
    clearAllGenUIDrafts()
  })

  afterEach(() => {
    cleanup()
  })

  it("fails closed when tweet_card feature flag is OFF and suppresses Always allow / standing approvals on generic fallback", async () => {
    api.flags[FLAG_TWEET_CARD] = false
    const row: ToolApproval = {
      id: "approval-tweet-1",
      status: "pending",
      toolName: "x_create_post",
      arguments: { account_handle: "@heyditto", text: "Hello from Ditto" },
      expiresAt: future(),
      standingApproval: {
        eligible: true,
        active: false,
        actionLabel: "X posts",
      },
      presentation: {
        kind: "tweet_send",
        provider: "x",
        action: "post",
        account: "@heyditto",
        text: "Hello from Ditto",
        editable: true,
        editableFields: ["text"],
        standingApprovalDisabled: true,
        maxLength: 280,
      },
    }
    api.get.mockResolvedValueOnce(row)

    renderApprovalCard(makeProposal())

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^Approve$/i })).toBeTruthy()
    })
    expect(document.querySelector("[data-tweet-card]")).toBeNull()
    // Neither Always allow nor StandingApprovalBar may appear for X write tools
    // on the generic fallback.
    expect(document.querySelector("[data-tool-approval-always]")).toBeNull()
    expect(screen.queryByText(/Always allow/i)).toBeNull()
  })

  it("suppresses Always allow on generic fallback when server row has no tweet presentation", async () => {
    const row: ToolApproval = {
      id: "approval-tweet-1",
      status: "pending",
      toolName: "x_reply_post",
      arguments: { text: "Reply text" },
      expiresAt: future(),
      standingApproval: {
        eligible: true,
        active: false,
        actionLabel: "X replies",
      },
    }
    api.get.mockResolvedValueOnce(row)

    renderApprovalCard(makeProposal("x_reply_post"))

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^Approve$/i })).toBeTruthy()
    })
    expect(document.querySelector("[data-tweet-card]")).toBeNull()
    expect(document.querySelector("[data-tool-approval-always]")).toBeNull()
    expect(screen.queryByText(/Always allow/i)).toBeNull()
  })

  it("renders draft text, attached media with SRT caption, target account, edits text, sends without tokens, and shows Open in X when sent", async () => {
    const pendingRow: ToolApproval = {
      id: "approval-tweet-1",
      status: "pending",
      toolName: "x_create_post",
      arguments: { account_handle: "@heyditto", text: "Initial draft" },
      expiresAt: future(),
      presentation: {
        kind: "tweet_send",
        provider: "x",
        action: "post",
        account: "@heyditto",
        text: "Initial draft",
        editable: true,
        editableFields: ["text"],
        maxLength: 280,
        attachments: 1,
        media: [
          {
            fileName: "walkthrough.mp4",
            mimeType: "video/mp4",
            mediaType: "video",
            sizeBytes: 3_145_728,
            altText: "Product launch clip",
            captionTrack: {
              fileName: "walkthrough.srt",
              mimeType: "application/x-subrip",
              languageCode: "en",
            },
          },
        ],
        targetPost: {
          action: "post",
          accountHandle: "@heyditto",
        },
        standingApprovalDisabled: true,
      },
    }
    const appliedRow: ToolApproval = {
      ...pendingRow,
      status: "applied",
      result: {
        sent: true,
        data: { id: "1900123456789012345" },
      },
      presentation: {
        ...pendingRow.presentation!,
        text: "Edited launch post!",
        editable: false,
        editableFields: [],
        openTarget: {
          deepLink: "twitter://status?id=1900123456789012345",
          webUrl: "https://x.com/heyditto/status/1900123456789012345",
          postId: "1900123456789012345",
          handle: "heyditto",
        },
      },
    }

    api.get.mockResolvedValueOnce(pendingRow)
    api.approve.mockResolvedValueOnce({ ok: appliedRow })

    renderApprovalCard(makeProposal())

    await waitFor(() => {
      expect(screen.getByText("@heyditto")).toBeTruthy()
    })
    expect(screen.getByText("Pending approval")).toBeTruthy()
    expect(screen.getByText("walkthrough.mp4")).toBeTruthy()
    expect(screen.getByText("walkthrough.srt")).toBeTruthy()
    expect(screen.getByText(/Product launch clip/)).toBeTruthy()
    // Never auto-posts and never renders an "Always allow" button.
    expect(screen.queryByText(/Always allow/i)).toBeNull()

    // Edit draft text and send
    const textarea = document.querySelector(
      "textarea[data-tweet-text]"
    ) as HTMLTextAreaElement
    expect(textarea).toBeTruthy()
    fireEvent.input(textarea, { target: { value: "Edited launch post!" } })
    flush()
    expect(screen.getByText("Edited")).toBeTruthy()

    const postButton = document.querySelector(
      "[data-tweet-send]"
    ) as HTMLButtonElement
    fireEvent.click(postButton)

    await waitFor(() => {
      expect(api.approve).toHaveBeenCalledTimes(1)
    })
    const [calledId, calledOptions] = api.approve.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ]
    expect(calledId).toBe("approval-tweet-1")
    expect(calledOptions.edits).toEqual({ text: "Edited launch post!" })
    expect(calledOptions.always).toBeFalsy()
    // Security proof: no token, cookie (auth_token/ct0/twid/kdt), or secret
    // ever enters the approval request body.
    expect(containsSensitiveToken(calledOptions)).toBe(false)

    // Sent state collapses with "Open in X" deep-link button
    await waitFor(() => {
      expect(screen.getByText("Open in X")).toBeTruthy()
    })
    const openBtn = document.querySelector(
      'a[data-open-in-app="x"]'
    ) as HTMLAnchorElement
    expect(openBtn.dataset.deepLink).toBe(
      "twitter://status?id=1900123456789012345"
    )
    expect(openBtn.dataset.webUrl).toBe(
      "https://x.com/heyditto/status/1900123456789012345"
    )
    fireEvent.click(openBtn)
    await waitFor(() => {
      expect(api.openExternal).toHaveBeenCalledWith(
        "twitter://status?id=1900123456789012345"
      )
    })
  })

  it("blocks sending immediately when device-local X session is disconnected/revoked", () => {
    const onSend = vi.fn()
    const [draft, setDraft] = createSignal<string | undefined>(undefined)

    render(() => (
      <TweetCard
        cardId="card-revoked"
        state={() => "pending"}
        presentation={() => ({
          kind: "tweet_send",
          provider: "x",
          action: "post",
          account: "@heyditto",
          text: "Should not send when logged out",
          editable: true,
          editableFields: ["text"],
          maxLength: 280,
        })}
        placeholderText={() => "Should not send when logged out"}
        result={() => undefined}
        draft={draft}
        setDraft={setDraft}
        decisionError={() => ""}
        localSessionConnected={() => false}
        onSend={onSend}
        onDiscard={vi.fn()}
      />
    ))

    expect(document.querySelector("[data-tweet-disconnected]")).toBeTruthy()
    const sendBtn = document.querySelector(
      "[data-tweet-send]"
    ) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(true)
    fireEvent.click(sendBtn)
    expect(onSend).not.toHaveBeenCalled()
  })

  it("supports standalone TweetDraftCard lifecycle: draft -> edit -> pending_approval -> sent -> Open in X", async () => {
    const proposal: TweetDraftCardProposal = {
      kind: "tweet_draft_card",
      draftId: "draft-card-1",
      action: "post",
      text: "First draft",
      account: "@heyditto",
      media: [
        {
          fileName: "screenshot.png",
          mimeType: "image/png",
          kind: "image",
          sizeBytes: 245_760,
          altText: "Chat screenshot",
        },
      ],
      status: "draft",
    }
    const onSubmitDraft = vi.fn().mockResolvedValueOnce({
      ok: true,
      result: { sent: true, tweet_id: "1987654321098765432" },
    })

    render(() => (
      <TweetDraftCard proposal={proposal} onSubmitDraft={onSubmitDraft} />
    ))

    expect(screen.getByText("Draft")).toBeTruthy()
    expect(screen.getByText("screenshot.png")).toBeTruthy()

    const textarea = document.querySelector(
      "textarea[data-tweet-text]"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Ready to ship!" } })
    flush()

    // First tap moves draft -> pending_approval (never auto-posts from raw draft)
    const sendBtn = document.querySelector(
      "[data-tweet-send]"
    ) as HTMLButtonElement
    fireEvent.click(sendBtn)
    flush()
    expect(onSubmitDraft).not.toHaveBeenCalled()
    expect(screen.getByText("Pending approval")).toBeTruthy()

    // Second explicit tap confirms approval and invokes the X write handler
    fireEvent.click(sendBtn)
    await waitFor(() => {
      expect(onSubmitDraft).toHaveBeenCalledTimes(1)
    })
    expect(onSubmitDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        draftId: "draft-card-1",
        action: "post",
        text: "Ready to ship!",
        account: "@heyditto",
      })
    )
    expect(containsSensitiveToken(onSubmitDraft.mock.calls[0])).toBe(false)

    await waitFor(() => {
      expect(screen.getByText("Open in X")).toBeTruthy()
    })
  })

  it("aligns with Option 2 xLocalStatus: reflects autonomous mode + user presence and blocks on disconnect", () => {
    const onSend = vi.fn()
    const [draft, setDraft] = createSignal<string | undefined>(undefined)

    // Connected with opt-in allow_autonomous + requireUserPresence: displays
    // policy chips cleanly, resolves @username from local session, and NEVER
    // auto-posts on mount.
    const { unmount } = render(() => (
      <TweetCard
        cardId="card-opt2-autonomous"
        state={() => "pending"}
        presentation={() => ({
          kind: "tweet_send",
          provider: "x",
          action: "post",
          text: "Hello from Option 2",
          editable: true,
          editableFields: ["text"],
          maxLength: 280,
        })}
        placeholderText={() => "Hello from Option 2"}
        result={() => undefined}
        draft={draft}
        setDraft={setDraft}
        decisionError={() => ""}
        xLocalStatus={() => ({
          supported: true,
          platform: "desktop",
          connected: true,
          vaultAvailable: true,
          storageBackend: "macos_keychain",
          pendingAuth: false,
          userPresenceSupported: true,
          account: { id: "42", username: "heyditto", name: "Ditto" },
          connectedAt: "2026-12-08T00:00:00Z",
          policy: {
            writeApprovalMode: "allow_autonomous",
            requireUserPresence: true,
          },
        })}
        onSend={onSend}
        onDiscard={vi.fn()}
      />
    ))

    expect(screen.getByText("@heyditto")).toBeTruthy()
    expect(
      document.querySelector('[data-tweet-policy-mode="allow_autonomous"]')
    ).toBeTruthy()
    expect(
      document.querySelector('[data-tweet-user-presence="true"]')
    ).toBeTruthy()
    expect(onSend).not.toHaveBeenCalled()
    unmount()

    // Disconnected Option 2 desktop session blocks send immediately.
    render(() => (
      <TweetCard
        cardId="card-opt2-disconnected"
        state={() => "pending"}
        presentation={() => ({
          kind: "tweet_send",
          provider: "x",
          action: "post",
          account: "@heyditto",
          text: "Blocked after disconnect",
          editable: true,
          editableFields: ["text"],
          maxLength: 280,
        })}
        placeholderText={() => "Blocked after disconnect"}
        result={() => undefined}
        draft={draft}
        setDraft={setDraft}
        decisionError={() => ""}
        xLocalStatus={() => ({
          supported: true,
          platform: "desktop",
          connected: false,
          vaultAvailable: true,
          storageBackend: "macos_keychain",
          pendingAuth: false,
          userPresenceSupported: true,
          account: null,
          connectedAt: null,
          policy: {
            writeApprovalMode: "always_ask",
            requireUserPresence: false,
          },
        })}
        onSend={onSend}
        onDiscard={vi.fn()}
      />
    ))

    expect(document.querySelector("[data-tweet-disconnected]")).toBeTruthy()
    const sendBtn = document.querySelector(
      "[data-tweet-send]"
    ) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(true)
  })

  it("prevents double-posting on lost confirmation and resolves via authoritative attempt check", async () => {
    const proposal: TweetDraftCardProposal = {
      kind: "tweet_draft_card",
      draftId: "draft-uncertain-1",
      action: "post",
      text: "Post once only",
      account: "@heyditto",
      media: [],
      status: "pending_approval",
    }
    const onSubmitDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error("network timeout after post"))
    const onCheckAttemptStatus = vi.fn().mockResolvedValueOnce({
      status: "sent" as const,
      result: { sent: true, tweet_id: "1999111222333444555" },
    })

    render(() => (
      <TweetDraftCard
        proposal={proposal}
        onSubmitDraft={onSubmitDraft}
        onCheckAttemptStatus={onCheckAttemptStatus}
      />
    ))

    const sendBtn = document.querySelector(
      "[data-tweet-send]"
    ) as HTMLButtonElement
    fireEvent.click(sendBtn)

    await waitFor(() => {
      expect(screen.getByText(/Check X before retrying/i)).toBeTruthy()
    })
    expect(onSubmitDraft).toHaveBeenCalledTimes(1)

    // Clicking "Check again" queries authoritative status rather than
    // blindly resetting to pending_approval and double-posting.
    const checkBtn = screen.getByRole("button", { name: /Check again/i })
    fireEvent.click(checkBtn)

    await waitFor(() => {
      expect(onCheckAttemptStatus).toHaveBeenCalledWith("draft-uncertain-1")
    })
    await waitFor(() => {
      expect(screen.getByText("Open in X")).toBeTruthy()
    })
    // Crucially, onSubmitDraft was NEVER called a second time.
    expect(onSubmitDraft).toHaveBeenCalledTimes(1)
  })

  it("fails closed when onSubmitDraft returns { ok: false } without confirmedNotSent and preserves draft edits across remount", async () => {
    sessionStorage.clear()
    const proposal: TweetDraftCardProposal = {
      kind: "tweet_draft_card",
      draftId: "draft-remount-and-fail-closed-1",
      action: "post",
      text: "Original draft",
      account: "@heyditto",
      media: [],
      status: "pending_approval",
    }

    // 1. Edit draft, unmount, remount: edit persists via sessionStorage.
    const firstRender = render(() => <TweetDraftCard proposal={proposal} />)
    const textarea = document.querySelector(
      "textarea[data-tweet-text]"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Persisted edit!" } })
    flush()
    firstRender.unmount()

    const onSubmitDraft = vi.fn().mockResolvedValueOnce({
      ok: false as const,
      error: "Upstream timeout",
    })
    const onCheckAttemptStatus = vi
      .fn()
      .mockResolvedValueOnce({ status: "unknown" as const })

    render(() => (
      <TweetDraftCard
        proposal={proposal}
        onSubmitDraft={onSubmitDraft}
        onCheckAttemptStatus={onCheckAttemptStatus}
      />
    ))
    const remountedTextarea = document.querySelector(
      "textarea[data-tweet-text]"
    ) as HTMLTextAreaElement
    expect(remountedTextarea.value).toBe("Persisted edit!")

    // 2. Submit returns { ok: false } without confirmedNotSent -> must NOT
    // unlock retry directly when Check again returns unknown.
    fireEvent.click(
      document.querySelector("[data-tweet-send]") as HTMLButtonElement
    )
    await waitFor(() => {
      expect(screen.getByText(/Upstream timeout/i)).toBeTruthy()
    })
    fireEvent.click(screen.getByRole("button", { name: /Check again/i }))
    await waitFor(() => {
      expect(onCheckAttemptStatus).toHaveBeenCalledWith(
        "draft-remount-and-fail-closed-1"
      )
    })
    expect(document.querySelector("[data-tweet-send]")).toBeNull()
    expect(onSubmitDraft).toHaveBeenCalledTimes(1)

    // 3. Remounting the card with the same draftId preserves the uncertain-send
    // lock across same-tab reloads so it cannot re-submit until checked.
    cleanup()
    const onSubmitAfterReload = vi.fn()
    const onCheckAfterReload = vi
      .fn()
      .mockResolvedValueOnce({ status: "not_sent" as const })
    render(() => (
      <TweetDraftCard
        proposal={proposal}
        onSubmitDraft={onSubmitAfterReload}
        onCheckAttemptStatus={onCheckAfterReload}
      />
    ))
    expect(document.querySelector("[data-tweet-send]")).toBeNull()
    expect(screen.getByText(/Check X before retrying/i)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Check again/i }))
    await waitFor(() => {
      expect(onCheckAfterReload).toHaveBeenCalledWith(
        "draft-remount-and-fail-closed-1"
      )
    })
    await waitFor(() => {
      expect(document.querySelector("[data-tweet-send]")).toBeTruthy()
    })
    expect(onSubmitAfterReload).not.toHaveBeenCalled()
    sessionStorage.clear()
  })

  it("resets standalone draft text when proposal draftId changes without overwriting the new draft's saved text", () => {
    sessionStorage.clear()
    const draftKey = (id: string, uid = api.user()?.uid) =>
      `ditto:tweet-draft:v2:${JSON.stringify([uid, id])}`
    sessionStorage.setItem(draftKey("draft-a", "someone-else"), "Not yours")
    sessionStorage.setItem(draftKey("draft-a"), "Saved edit for A")
    sessionStorage.setItem("ditto:tweet-draft:draft-a", "Nobody's")
    sessionStorage.setItem(draftKey("draft-b"), "Saved edit for B")

    const makeDraft = (
      draftId: string,
      text: string
    ): TweetDraftCardProposal => ({
      kind: "tweet_draft_card",
      draftId,
      action: "post",
      text,
      account: "@heyditto",
      media: [],
      status: "draft",
    })

    const [proposal, setProposal] = createSignal(makeDraft("draft-a", "Base A"))
    render(() => <TweetDraftCard proposal={proposal()} />)

    const textarea = () =>
      document.querySelector("textarea[data-tweet-text]") as HTMLTextAreaElement
    expect(textarea().value).toBe("Saved edit for A")

    setProposal(makeDraft("draft-b", "Base B"))
    flush()
    expect(textarea().value).toBe("Saved edit for B")
    expect(sessionStorage.getItem(draftKey("draft-b"))).toBe("Saved edit for B")
    expect(sessionStorage.getItem(draftKey("draft-a"))).toBe("Saved edit for A")
    sessionStorage.clear()
  })

  it("shows a draft that gets its account while the card is open", async () => {
    sessionStorage.clear()
    sessionStorage.setItem("ditto:tweet-draft:draft-a", "Written before")
    render(() => (
      <TweetDraftCard
        proposal={{
          kind: "tweet_draft_card",
          draftId: "draft-a",
          action: "post",
          text: "Base",
          account: "@heyditto",
          media: [],
          status: "draft",
        }}
      />
    ))
    const text = () =>
      document.querySelector<HTMLTextAreaElement>("textarea[data-tweet-text]")
        ?.value
    expect(text()).toBe("Base")
    settleUnownedTweetDrafts("user-1", ["user-1"])
    await waitFor(() => expect(text()).toBe("Written before"))
    sessionStorage.clear()
  })

  it("renders proposal-only x_write_proposal result as device handoff instead of Failed", () => {
    const [draft, setDraft] = createSignal<string | undefined>(undefined)

    render(() => (
      <TweetCard
        cardId="card-handoff"
        state={() => "applied"}
        presentation={() => ({
          kind: "tweet_send",
          provider: "x",
          action: "post",
          account: "@heyditto",
          text: "Handed off to device",
          editable: false,
          editableFields: [],
          maxLength: 280,
        })}
        placeholderText={() => "Handed off to device"}
        result={() => ({
          ok: true,
          kind: "x_write_proposal",
          status: "awaiting_confirmation",
        })}
        draft={draft}
        setDraft={setDraft}
        decisionError={() => ""}
        onSend={vi.fn()}
        onDiscard={vi.fn()}
      />
    ))

    expect(
      screen.getByText(/Draft ready on your device to review and send/i)
    ).toBeTruthy()
    expect(document.querySelector('[data-tweet-outcome="failed"]')).toBeNull()
  })
})
