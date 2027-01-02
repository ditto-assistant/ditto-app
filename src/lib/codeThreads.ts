import { createSignal } from "solid-js"
import { onAccountStorageForgotten } from "@/lib/accountStorage"

/**
 * Which chat threads are Ditto Code tasks.
 *
 * A Router code task is a chat thread: the harness in the task's VM talks to
 * Ditto Router, which records the run into the thread, so the task opens on
 * the chat surface — ChatFeed, the chat composer, the chat queue — like any
 * conversation. Only the shell's framing differs: while a code thread is open
 * the rail shows Code, and the thread gets its task bar.
 *
 * Two sources say a thread is a code task: the thread's own metadata
 * (`codeTask`, or the Ditto Code endpoint's `inference.systemKind`), and the
 * task list, which knows each task's thread before the session list has
 * loaded it. This module has no other imports so the shell (shell) can read
 * it without a cycle.
 */

const STORAGE_KEY = "ditto:code-threads:v2"
const MAX_REMEMBERED = 200

/** A thread's latest known run: continuations add runs to one thread. */
interface CodeThreadEntry {
  jobId: string
  /** The run's creation time (epoch ms); a newer run replaces an older one. */
  at: number
  /** The account that was signed in when it was recorded. */
  uid?: string
}

let account = ""
/** The auth provider names the signed-in account, for what is recorded next. */
export function setCodeThreadAccount(uid: string): void {
  account = uid
}

function load(): Map<string, CodeThreadEntry> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as [string, CodeThreadEntry][]) : []
    return new Map(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Map()
  }
}

let entries: ReadonlyMap<string, CodeThreadEntry> = load()
const [known, setKnown] =
  createSignal<ReadonlyMap<string, CodeThreadEntry>>(entries)

/**
 * Record that run `jobId` (created at `createdAt`) belongs to `threadId`.
 * Only a newer run replaces the recorded one, and the registry is read
 * from its synchronous snapshot here, so callers may record from an effect that also reads it:
 * with a thread's runs arriving in any order the entry settles on the newest
 * instead of flipping between them.
 */
export function rememberCodeThread(
  threadId: string,
  jobId: string,
  createdAt?: string | number | null
): void {
  rememberCodeThreads([{ threadId, id: jobId, createdAt }])
}

/** Hydrating a page of jobs should publish and persist the registry once. */
export function rememberCodeThreads(
  jobs: readonly {
    threadId?: string | null
    id: string
    createdAt?: string | number | null
  }[]
): void {
  let next: Map<string, CodeThreadEntry> | undefined
  for (const { threadId, id: jobId, createdAt } of jobs) {
    if (!threadId || !jobId) continue
    const at =
      typeof createdAt === "number"
        ? createdAt
        : Date.parse(createdAt ?? "") || 0
    const existing = (next ?? entries).get(threadId)
    if (existing && (existing.jobId === jobId || existing.at > at)) continue
    next ??= new Map(entries)
    next.delete(threadId)
    next.set(threadId, { jobId, at, uid: account })
    while (next.size > MAX_REMEMBERED) {
      const oldest = next.keys().next().value
      if (oldest === undefined) break
      next.delete(oldest)
    }
  }
  if (!next) return
  entries = next
  setKnown(next)
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // The in-memory registry still works without storage.
  }
}

/** The thread's latest known run, when the app has seen one. */
export function codeThreadJobId(threadId: string | null | undefined) {
  return threadId ? known().get(threadId)?.jobId : undefined
}

/** The Ditto Code endpoint's system marker on inference thread metadata. */
export const DITTO_CODE_SYSTEM_KIND = "ditto-code"

interface CodeThreadMetadata {
  codeTask?: { jobId?: string } | null
  inference?: { systemKind?: string } | null
  personalPR?: boolean | null
}

/** Whether a thread's metadata marks it as a Ditto Code thread. */
export function isCodeThreadMetadata(
  metadata: CodeThreadMetadata | null | undefined
): boolean {
  return (
    !!metadata?.codeTask ||
    metadata?.inference?.systemKind === DITTO_CODE_SYSTEM_KIND
  )
}

/** Whether a thread's metadata marks it as a personal GitHub PR conversation. */
export function isPersonalPRThreadMetadata(
  metadata: CodeThreadMetadata | null | undefined
): boolean {
  return metadata?.personalPR === true
}

/**
 * Lightweight, account-scoped cache of recently opened personal PR threads so
 * the chat header bar and Code rail framing paint immediately before the live
 * GitHub access recheck resolves. Never treated as an authorization grant.
 */
export interface PersonalPRThreadSummary {
  repository: string
  number: number
  title: string
  url?: string
  state?: "open" | "closed" | "merged"
  draft?: boolean
  authorLogin?: string
  baseRef?: string
  headRef?: string
  headSha?: string
  additions?: number
  deletions?: number
  changedFiles?: number
}

const PR_THREADS_STORAGE_KEY = "ditto:personal-pr-threads:v1"
const MAX_REMEMBERED_PR_THREADS = 100

function prThreadKey(uid: string, threadId: string): string {
  return `${uid}\u0000${threadId}`
}

function loadPersonalPRThreads(): Map<string, PersonalPRThreadSummary> {
  try {
    const raw = sessionStorage.getItem(PR_THREADS_STORAGE_KEY)
    const parsed = raw
      ? (JSON.parse(raw) as [string, PersonalPRThreadSummary][])
      : []
    return new Map(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Map()
  }
}

let prEntries: ReadonlyMap<string, PersonalPRThreadSummary> =
  loadPersonalPRThreads()
const [knownPRThreads, setKnownPRThreads] =
  createSignal<ReadonlyMap<string, PersonalPRThreadSummary>>(prEntries)

export function rememberPersonalPRThread(
  uid: string,
  threadId: string,
  summary: PersonalPRThreadSummary
): void {
  if (!uid || !threadId) return
  const key = prThreadKey(uid, threadId)
  // Multiple evidence cards subscribe to the same detail. Avoid repeatedly
  // invalidating every mounted PR subscriber while hydrating the thread.
  const prior = prEntries.get(key)
  if (prior && JSON.stringify(prior) === JSON.stringify(summary)) return
  const next = new Map(prEntries)
  next.delete(key)
  next.set(key, summary)
  while (next.size > MAX_REMEMBERED_PR_THREADS) {
    const oldest = next.keys().next().value
    if (oldest === undefined) break
    next.delete(oldest)
  }
  prEntries = next
  setKnownPRThreads(next)
  try {
    sessionStorage.setItem(PR_THREADS_STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // In-memory cache still works when sessionStorage is unavailable.
  }
}

export function forgetPersonalPRThread(uid: string, threadId: string): void {
  if (!uid || !threadId) return
  const key = prThreadKey(uid, threadId)
  if (!prEntries.has(key)) return
  const next = new Map(prEntries)
  next.delete(key)
  prEntries = next
  setKnownPRThreads(next)
  try {
    sessionStorage.setItem(PR_THREADS_STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // Ignore storage errors.
  }
}

onAccountStorageForgotten((uid, unsavedWork) => {
  const kept = [...prEntries].filter(
    ([key]) => !key.startsWith(prThreadKey(uid, ""))
  )
  if (kept.length !== prEntries.size) {
    prEntries = new Map(kept)
    setKnownPRThreads(prEntries)
    store(PR_THREADS_STORAGE_KEY, kept)
  }
  // An entry without an account is from an earlier version. It is only a
  // shortcut that loading the task finds again, so it goes on a removal.
  const threads = [...entries].filter(
    ([, entry]) => entry.uid !== uid && (entry.uid || unsavedWork !== "forget")
  )
  if (threads.length !== entries.size) {
    entries = new Map(threads)
    setKnown(entries)
    store(STORAGE_KEY, threads)
  }
})

function store(key: string, rows: readonly unknown[]): void {
  try {
    if (rows.length) sessionStorage.setItem(key, JSON.stringify(rows))
    else sessionStorage.removeItem(key)
  } catch {
    // In-memory registries still work without storage.
  }
}

export function personalPRThreadSummary(
  uid: string | null | undefined,
  threadId: string | null | undefined
): PersonalPRThreadSummary | undefined {
  if (!uid || !threadId) return undefined
  return knownPRThreads().get(prThreadKey(uid, threadId))
}

export function isKnownPersonalPRThread(
  uid: string | null | undefined,
  threadId: string | null | undefined
): boolean {
  return !!personalPRThreadSummary(uid, threadId)
}

// The code thread on screen, or null. ChatFeed owns the chat surface and sets
// this; the shell reads it to put the rail on Code.
// ChatFeed synchronously projects the active task into the shell from a
// render effect. That cross-component write is intentional, including when
// the feed mounts after navigating away from a not-found page.
const [active, setActive] = createSignal<string | null>(null, {
  ownedWrite: true,
})
export const activeCodeThreadId = active
export const setActiveCodeThreadId = setActive

// A Ditto Router endpoint thread open on ChatFeed, or null. Keeps the shell
// framed under the Code tab without turning the chat composer into a Ditto
// Code sandbox job composer (which reads `activeCodeThreadId`).
const [activeRouter, setActiveRouter] = createSignal<string | null>(null, {
  ownedWrite: true,
})
export const activeCodeRouterThreadId = activeRouter
export const setActiveCodeRouterThreadId = setActiveRouter

// A personal GitHub PR conversation open on ChatFeed, or null. Keeps the shell
// framed under the Code tab so the PR header bar and Code sidebar stay in view.
const [activePersonalPR, setActivePersonalPR] = createSignal<string | null>(
  null,
  {
    ownedWrite: true,
  }
)
export const activePersonalPRThreadId = activePersonalPR
export const setActivePersonalPRThreadId = setActivePersonalPR
