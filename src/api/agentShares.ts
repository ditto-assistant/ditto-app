import { createSignal } from "solid-js"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const SharedAgentSummarySchema = z.object({
  id: z.string(),
  ownerUid: z.string(),
  ownerHandle: z.string().optional().default(""),
  ownerName: z.string().optional().default(""),
  name: z.string(),
  status: z.string().optional().default("active"),
  mainThreadId: z.string(),
  shareId: z.string(),
  role: z.string().optional().default("editor"),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  lastActivityAt: z.string().nullable().optional(),
  sharedAt: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
  /**
   * Messages to the agent can be processed with its owner's own AI account.
   * The backend decides; an answer that says nothing about it counts as yes.
   */
  ownerAccountAnswers: z.boolean().optional().default(true),
})

export type SharedAgentSummary = z.infer<typeof SharedAgentSummarySchema>

export const SharedAgentsListResponseSchema = z.object({
  agents: z.array(SharedAgentSummarySchema).default([]),
})

export const AgentShareSchema = z.object({
  id: z.string(),
  userUid: z.string(),
  username: z.string().optional().default(""),
  displayName: z.string().optional().default(""),
  email: z.string().optional().default(""),
  role: z.string().optional().default("editor"),
  createdAt: z.string().optional().default(""),
})

export type AgentShare = z.infer<typeof AgentShareSchema>

export const AgentShareInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.string().optional().default("editor"),
  status: z.string().optional().default("pending"),
  createdAt: z.string().optional().default(""),
})

export type AgentShareInvite = z.infer<typeof AgentShareInviteSchema>

export const AgentSharesResponseSchema = z.object({
  shares: z.array(AgentShareSchema).default([]),
  invites: z.array(AgentShareInviteSchema).default([]),
})

export type AgentSharesResponse = z.infer<typeof AgentSharesResponseSchema>

export const CreateAgentShareResponseSchema = z.object({
  share: AgentShareSchema.optional(),
  invite: AgentShareInviteSchema.optional(),
})

export type CreateAgentShareResponse = z.infer<
  typeof CreateAgentShareResponseSchema
>

export const DeleteAgentShareResponseSchema = z.object({
  revoked: z.boolean().default(true),
})

export const AgentParticipantSchema = z.object({
  uid: z.string(),
  handle: z.string().optional().default(""),
  name: z.string().optional().default(""),
  isOwner: z.boolean().optional().default(false),
})

export type AgentParticipant = z.infer<typeof AgentParticipantSchema>

export const AgentParticipantsResponseSchema = z.object({
  participants: z.array(AgentParticipantSchema).default([]),
})

export function sharedAgentsWithMeUrl(): string {
  return "/api/v5/chat-agents/shared-with-me"
}

export function agentSharesUrl(agentId: string): string {
  return `/api/v5/chat-agents/${encodeURIComponent(agentId)}/shares`
}

export function agentParticipantsUrl(
  agentId: string,
  ownerUid?: string
): string {
  const base = `/api/v5/chat-agents/${encodeURIComponent(agentId)}/participants`
  if (ownerUid) {
    return `${base}?agentOwner=${encodeURIComponent(ownerUid)}`
  }
  return base
}

export async function createAgentShare(
  agentId: string,
  target: string
): Promise<CreateAgentShareResponse> {
  return fetchDittoAPIOrThrow(
    () => agentSharesUrl(agentId),
    CreateAgentShareResponseSchema,
    {
      method: "POST",
      body: { target: target.trim() },
    }
  )
}

export async function deleteAgentShare(
  agentId: string,
  shareId: string
): Promise<{ revoked: boolean }> {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId)}/shares/${encodeURIComponent(shareId)}`,
    DeleteAgentShareResponseSchema,
    {
      method: "DELETE",
    }
  )
}

// Detached reactive registry mapping shared personal agent thread/agent IDs to
// their plain SharedAgentSummary snapshot so conversation feed, WebSocket
// topics, REST queue fallback, and sender attribution resolve ownerUid cleanly
// without passing extra props across the entire app shell.
// Backed by a plain Map plus a reactive version signal so both synchronous API
// calls (before Solid 2 flush) and reactive memos see updates immediately.
let sharedAgentsMap: ReadonlyMap<string, SharedAgentSummary> = new Map()
const [sharedAgentsVersion, setSharedAgentsVersion] = createSignal(0, {
  ownedWrite: true,
})
let sharedAgentsPending: Promise<void> | null = null
let resolveSharedAgentsPending: (() => void) | null = null
let sharedAgentsLoaders = 0

export function isSharedAgentsLoading(): boolean {
  sharedAgentsVersion()
  return sharedAgentsPending !== null
}

export function markSharedAgentsLoading(): void {
  if (!sharedAgentsPending) {
    sharedAgentsPending = new Promise<void>((resolve) => {
      resolveSharedAgentsPending = resolve
    })
    setSharedAgentsVersion((v) => v + 1)
  }
}

export function beginSharedAgentsLoading(): () => void {
  sharedAgentsLoaders += 1
  markSharedAgentsLoading()
  let released = false
  return () => {
    if (released) return
    released = true
    sharedAgentsLoaders = Math.max(0, sharedAgentsLoaders - 1)
    if (sharedAgentsLoaders === 0) {
      finishSharedAgentsLoading()
    }
  }
}

export function finishSharedAgentsLoading(): void {
  sharedAgentsLoaders = 0
  const hadPending = sharedAgentsPending !== null
  const resolve = resolveSharedAgentsPending
  resolveSharedAgentsPending = null
  sharedAgentsPending = null
  if (hadPending) {
    setSharedAgentsVersion((v) => v + 1)
  }
  resolve?.()
}

/** The longest anything waits to learn who a chat belongs to. */
export const SHARED_AGENTS_WAIT_MS = 10_000

// Chats found in this account's own directory, each with the number of its
// confirmation. A list asked for before that doesn't decide about them, so they
// never wait for it.
let ownThreads = new Map<string, number>()
let ownConfirmations = 0

/** Read when a list is asked for, and handed to `setSharedAgentsRegistry` with it. */
export function ownThreadConfirmations(): number {
  return ownConfirmations
}

// Whose chat a shared one is, also after the share has ended: a message to it
// is for that agent or for nobody, never for this account's own Ditto.
let sharedOwners = new Map<string, string>()

/**
 * The account a personal chat belongs to when it is or was a shared one. An
 * agent can change hands, so the last word counts: the list of shared agents,
 * or this account's own directory (`confirmOwnThread`).
 */
export function sharedThreadOwner(
  threadId: string | null | undefined
): string | undefined {
  return threadId ? sharedOwners.get(threadId) : undefined
}
let wakeWaiting = Promise.withResolvers<void>()

export function confirmOwnThread(threadId: string): void {
  if (ownThreads.has(threadId)) return
  ownThreads.set(threadId, ++ownConfirmations)
  sharedOwners.delete(threadId)
  const shared = sharedAgentsMap.get(threadId)
  if (shared) {
    const next = new Map(sharedAgentsMap)
    next.delete(shared.id)
    next.delete(shared.mainThreadId)
    sharedAgentsMap = next
  }
  if (shared || sharedAgentsPending) setSharedAgentsVersion((v) => v + 1)
  if (!sharedAgentsPending) return
  const wake = wakeWaiting
  wakeWaiting = Promise.withResolvers<void>()
  wake.resolve()
}

/** Another account's directory follows: nothing known about chats carries over. */
export function forgetOwnThreads(): void {
  ownThreads = new Map()
  sharedOwners = new Map()
}

/**
 * Whether it is still open if a personal chat is this account's own or shared
 * with it. A request for it needs the owner, so it waits.
 */
export function isSharedOwnerPending(
  threadId: string | null | undefined
): boolean {
  sharedAgentsVersion()
  return (
    !!threadId &&
    threadId !== "main" &&
    sharedAgentsPending !== null &&
    !ownThreads.has(threadId) &&
    !sharedAgentsMap.has(threadId)
  )
}

/** Resolves once `isSharedOwnerPending(threadId)` is over. */
export async function waitForSharedOwner(
  threadId: string,
  signal?: AbortSignal
): Promise<void> {
  const end = Date.now() + SHARED_AGENTS_WAIT_MS
  while (isSharedOwnerPending(threadId) && Date.now() < end)
    await waitForSharedAgentsRegistry(
      end - Date.now(),
      signal,
      wakeWaiting.promise
    )
}

export async function waitForSharedAgentsRegistry(
  timeoutMs = 5_000,
  signal?: AbortSignal,
  wake?: Promise<void>
): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError")
  }
  const pending = sharedAgentsPending
  if (!pending) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    const racers: Promise<void>[] = [pending]
    if (wake) racers.push(wake)
    if (timeoutMs > 0) {
      racers.push(
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        })
      )
    }
    if (signal) {
      racers.push(
        new Promise<void>((_resolve, reject) => {
          onAbort = () =>
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
          signal.addEventListener("abort", onAbort, { once: true })
        })
      )
    }
    await Promise.race(racers)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (signal && onAbort) signal.removeEventListener("abort", onAbort)
  }
}

/**
 * `askedAt` is `ownThreadConfirmations()` from when the list was asked for: a
 * chat confirmed as this account's own since then stays its own.
 */
export function setSharedAgentsRegistry(
  agents: readonly SharedAgentSummary[],
  askedAt = ownConfirmations
): void {
  const next = new Map<string, SharedAgentSummary>()
  for (const agent of agents) {
    if ((ownThreads.get(agent.mainThreadId || agent.id) ?? 0) > askedAt)
      continue
    const plain: SharedAgentSummary = {
      id: agent.id,
      ownerUid: agent.ownerUid,
      ownerHandle: agent.ownerHandle,
      ownerName: agent.ownerName,
      name: agent.name,
      status: agent.status,
      mainThreadId: agent.mainThreadId,
      shareId: agent.shareId,
      role: agent.role,
      metadata: { ...agent.metadata },
      lastActivityAt: agent.lastActivityAt,
      sharedAt: agent.sharedAt,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
      // A saved answer from before the field is restored without the schema.
      ownerAccountAnswers: agent.ownerAccountAnswers !== false,
    }
    if (plain.mainThreadId) {
      next.set(plain.mainThreadId, plain)
      sharedOwners.set(plain.mainThreadId, plain.ownerUid)
      ownThreads.delete(plain.mainThreadId)
    }
    if (plain.id) next.set(plain.id, plain)
  }
  sharedAgentsMap = next
  setSharedAgentsVersion((v) => v + 1)
  if (sharedAgentsLoaders === 0) {
    finishSharedAgentsLoading()
  }
}

export function getSharedAgentForThread(
  threadOrAgentId: string | null | undefined
): SharedAgentSummary | undefined {
  sharedAgentsVersion()
  if (!threadOrAgentId) return undefined
  return sharedAgentsMap.get(threadOrAgentId)
}

/** Whether a guest in this chat is told about the owner's AI account. */
export function sharedAgentNeedsNotice(
  threadId: string | null | undefined
): boolean {
  const shared = getSharedAgentForThread(threadId)
  return !!shared && shared.ownerAccountAnswers !== false
}
