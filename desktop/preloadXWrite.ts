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
  readonly userApproved?: boolean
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

export type DesktopXWriteResult =
  | { ok: true; value: DesktopXWriteReceipt }
  | { ok: false; code: string; message?: string }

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
})
