import { ipcRenderer } from "electron"

const CHANNEL = "desktop:x-write"

export type DesktopXWriteAction =
  | "create_post"
  | "reply_post"
  | "repost"
  | "quote_post"
  | "send_dm"

export type DesktopXReplySettings =
  | "everyone"
  | "mentionedUsers"
  | "following"
  | "subscribers"
  | "verified"

export interface DesktopXWriteRequest {
  readonly senderAccountId?: string
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: DesktopXWriteAction
  readonly text?: string
  readonly targetPostId?: string
  readonly replySettings?: DesktopXReplySettings
  readonly mediaIds?: readonly string[]
  readonly recipientHandle?: string
  readonly recipientUserId?: string
  readonly dmConversationId?: string
  readonly encryptedDm?: boolean
  readonly localDmPin?: string
}

export interface DesktopXWriteReceipt {
  readonly action: DesktopXWriteAction
  readonly postId?: string
  readonly postUrl?: string
  readonly targetPostId?: string
  readonly reposted?: boolean
  readonly dmEventId?: string
  readonly dmConversationId?: string
  readonly dmContentOmitted?: boolean
}

export type DesktopXWriteProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface DesktopXWriteProposalStatus {
  readonly proposalId: string
  readonly executed: boolean
  readonly outcome?: DesktopXWriteProposalOutcome
  readonly receipt?: DesktopXWriteReceipt
  readonly executedAt?: string
}

export interface DesktopXWriteCapabilities {
  readonly browserReplySupported?: boolean
  readonly encryptedDmSupported: boolean
}

export type DesktopXWriteResult =
  | { ok: true; value: DesktopXWriteReceipt }
  | { ok: false; code: string; message?: string }

export type DesktopXWriteStatusResult =
  | { ok: true; status: DesktopXWriteProposalStatus }
  | { ok: false; code: string; message?: string }

export type DesktopXWriteCapabilitiesResult =
  | { ok: true; capabilities: DesktopXWriteCapabilities }
  | { ok: false; code: string }

const VALID_ACTIONS = new Set<string>([
  "create_post",
  "reply_post",
  "repost",
  "quote_post",
  "send_dm",
])

function sanitizeReceipt(raw: unknown): DesktopXWriteReceipt | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.action !== "string" || !VALID_ACTIONS.has(r.action)) {
    return null
  }
  return {
    action: r.action as DesktopXWriteAction,
    ...(typeof r.postId === "string" ? { postId: r.postId } : {}),
    ...(typeof r.postUrl === "string" ? { postUrl: r.postUrl } : {}),
    ...(typeof r.targetPostId === "string"
      ? { targetPostId: r.targetPostId }
      : {}),
    ...(typeof r.reposted === "boolean" ? { reposted: r.reposted } : {}),
    ...(typeof r.dmEventId === "string" ? { dmEventId: r.dmEventId } : {}),
    ...(typeof r.dmConversationId === "string"
      ? { dmConversationId: r.dmConversationId }
      : {}),
    ...(r.dmContentOmitted === true ? { dmContentOmitted: true } : {}),
  }
}

/**
 * Sanitized preload bridge for Ditto Desktop's main-process X write executor.
 * Raw X session cookies never cross IPC; only sanitized receipts return.
 */
export const xWritePreload = Object.freeze({
  async execute(request: DesktopXWriteRequest): Promise<DesktopXWriteResult> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "execute", request)) as {
      ok?: unknown
      value?: unknown
      code?: unknown
      message?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeReceipt(raw.value)
      if (value) return { ok: true, value }
    }
    return {
      ok: false,
      code: typeof raw?.code === "string" ? raw.code : "failed",
      ...(typeof raw?.message === "string" ? { message: raw.message } : {}),
    }
  },
  async getProposalStatus(
    proposalId: string
  ): Promise<DesktopXWriteStatusResult> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "status", {
      proposalId,
    })) as {
      ok?: unknown
      status?: unknown
      code?: unknown
      message?: unknown
    } | null
    if (raw?.ok === true && raw.status && typeof raw.status === "object") {
      const s = raw.status as Record<string, unknown>
      const receipt = sanitizeReceipt(s.receipt) ?? undefined
      const outcome: DesktopXWriteProposalOutcome | undefined =
        s.outcome === "pending" ||
        s.outcome === "in_flight" ||
        s.outcome === "uncertain" ||
        s.outcome === "confirmed"
          ? s.outcome
          : undefined
      return {
        ok: true,
        status: {
          proposalId:
            typeof s.proposalId === "string" ? s.proposalId : proposalId,
          executed: s.executed === true,
          ...(outcome ? { outcome } : {}),
          ...(receipt ? { receipt } : {}),
          ...(typeof s.executedAt === "string"
            ? { executedAt: s.executedAt }
            : {}),
        },
      }
    }
    return {
      ok: false,
      code: typeof raw?.code === "string" ? raw.code : "failed",
      ...(typeof raw?.message === "string" ? { message: raw.message } : {}),
    }
  },
  async getCapabilities(): Promise<DesktopXWriteCapabilitiesResult> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "capabilities")) as {
      ok?: unknown
      capabilities?: unknown
      code?: unknown
    } | null
    if (
      raw?.ok === true &&
      raw.capabilities &&
      typeof raw.capabilities === "object"
    ) {
      const c = raw.capabilities as Record<string, unknown>
      return {
        ok: true,
        capabilities: {
          ...(c.browserReplySupported === true
            ? { browserReplySupported: true }
            : {}),
          encryptedDmSupported: c.encryptedDmSupported === true,
        },
      }
    }
    return {
      ok: false,
      code: typeof raw?.code === "string" ? raw.code : "failed",
    }
  },
})
