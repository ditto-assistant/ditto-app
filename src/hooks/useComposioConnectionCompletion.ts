import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import { completeComposioConnection } from "@/api/composio"
import { useAuth } from "@/hooks/useAuth"

type Pending = {
  slug: string
  id: string
  started: number
  authorizing?: boolean
}
const prefix = "apps:pending-composio:"
const lifetime = 15 * 60_000
const [revision, setRevision] = createSignal(0)
const memory = new Map<string, Pending[]>()
const inFlight = new Set<string>()

function read(uid: string): Pending[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(prefix + uid) ?? "[]")
    if (Array.isArray(rows))
      return rows.filter(
        (r): r is Pending =>
          r &&
          typeof r.slug === "string" &&
          typeof r.id === "string" &&
          typeof r.started === "number" &&
          Date.now() - r.started < lifetime
      )
  } catch {
    /* Fall back to this tab when storage is unavailable. */
  }
  return memory.get(uid) ?? []
}
function write(uid: string, rows: Pending[]) {
  memory.set(uid, rows)
  setRevision((n) => n + 1)
  try {
    localStorage.setItem(prefix + uid, JSON.stringify(rows))
  } catch {
    /* Best effort. */
  }
}

export function isComposioConnectionPending(uid: string, id: string) {
  revision()
  return read(uid).some((row) => row.id === id)
}

export function assertNoPendingComposioConnection(uid: string, slug: string) {
  if (
    inFlight.has(JSON.stringify([uid, slug])) ||
    read(uid).some((row) => row.slug === slug && row.authorizing !== false)
  ) {
    throw new Error(
      "Finish the current account connection before adding another."
    )
  }
}

// Mutation instances share a synchronous reservation until a response has
// entered the durable pending queue, closing the pre-response double-click gap.
export function reserveComposioConnectionRequest(uid: string, slug: string) {
  assertNoPendingComposioConnection(uid, slug)
  const key = JSON.stringify([uid, slug])
  inFlight.add(key)
  return () => inFlight.delete(key)
}

// Web Locks serialize the pre-response gap across same-origin tabs. Hold the
// lock until the response has entered the shared pending queue; never queue a
// second OAuth attempt behind an authorization the user is already reviewing.
export async function withComposioConnectionRequest<T>(
  uid: string,
  slug: string,
  request: () => Promise<T>
): Promise<T> {
  const release = reserveComposioConnectionRequest(uid, slug)
  try {
    if (!navigator.locks?.request) return await request()
    return await navigator.locks.request(
      `apps:connect-composio:${JSON.stringify([uid, slug])}`,
      { ifAvailable: true },
      async (lock) => {
        if (
          !lock ||
          read(uid).some(
            (row) => row.slug === slug && row.authorizing !== false
          )
        )
          throw new Error(
            "Finish the current account connection before adding another."
          )
        return request()
      }
    )
  } finally {
    release()
  }
}

// Closing a popup releases the overlap guard, but keeps verification queued:
// popup closure alone is not proof of either success or cancellation.
export function releaseComposioAuthorization(uid: string, id: string) {
  write(
    uid,
    read(uid).map((row) =>
      row.id === id ? { ...row, authorizing: false } : row
    )
  )
}

// Shared by Settings and template setup, including a remounted OAuth callback.
// Only IDs returned by an explicit connect action enter the completion queue.
export function useComposioConnectionCompletion(
  enabled: Accessor<boolean> = () => true
) {
  const { user } = useAuth()
  const client = useQueryClient()
  let running = false
  const warned = new Set<string>()
  const refresh = async () => {
    const uid = user()?.uid
    if (!uid || running) return
    running = true
    try {
      for (const pending of read(uid)) {
        if (user()?.uid !== uid) break
        const result = await completeComposioConnection(
          uid,
          pending.slug,
          pending.id
        )
        if (user()?.uid !== uid) break
        if (result.err) {
          if (!warned.has(pending.id)) {
            warned.add(pending.id)
            toast.error(
              "Couldn't verify the connected account yet. We'll retry."
            )
          }
          continue
        }
        if (!result.ok || result.ok.status === "pending") continue
        write(
          uid,
          read(uid).filter((row) => row.id !== pending.id)
        )
        if (result.ok.reused)
          toast.info(
            "This account is already connected. Use the existing account."
          )
        for (const queryKey of [
          ["composio-apps"],
          ["onboarding-journey"],
          ["automation-tools"],
          ["agent-tools"],
        ]) {
          void client.invalidateQueries({ queryKey })
        }
      }
    } finally {
      running = false
    }
  }
  createEffect(() => {
    if (!enabled() || !user()?.uid) return
    void refresh()
    const timer = window.setInterval(() => void refresh(), 3000)
    const focus = () => void refresh()
    window.addEventListener("focus", focus)
    onCleanup(() => {
      window.clearInterval(timer)
      window.removeEventListener("focus", focus)
    })
  })
  return (slug: string, id: string) => {
    const uid = user()?.uid
    if (!uid) return
    write(uid, [
      ...read(uid).filter((row) => row.id !== id),
      { slug, id, started: Date.now(), authorizing: true },
    ])
    void refresh()
  }
}
