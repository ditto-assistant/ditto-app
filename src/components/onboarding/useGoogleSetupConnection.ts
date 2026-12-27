import { createEffect, createMemo } from "solid-js"
import type { ComposioConnection } from "@/api/composio"
import { useGoogleWorkspaceBundle } from "@/components/apps/GoogleWorkspaceBundle"
import { GOOGLE_SUPER_SLUG } from "@/components/apps/googleWorkspace"
import { useAuth } from "@/hooks/useAuth"
import {
  markComposioAuthorizationReturned,
  pendingComposioAppConnect,
} from "@/hooks/useComposioConnectionCompletion"

const usable = (c: ComposioConnection) =>
  c.status === "ACTIVE" && !c.needsReconnect

/**
 * The Google services connection setup asks for, and `onConnected` once it is
 * verified. Shared by the setup chat's picker and LateGoogleConnection, so
 * both take the same connection as the answer.
 */
export function useGoogleSetupConnection(onConnected: () => void) {
  const { user } = useAuth()
  const bundle = useGoogleWorkspaceBundle()
  const apps = createMemo(() =>
    bundle
      .summary()
      .apps.filter(
        (a) =>
          a.slug === GOOGLE_SUPER_SLUG &&
          (a.connectionStatus === "connected"
            ? a.connections.some(usable)
            : ["available", "connecting"].includes(a.connectionStatus))
      )
  )
  const pending = (slug: string) =>
    user()?.uid ? pendingComposioAppConnect(user()!.uid, slug) : undefined
  // COOP can sever the popup before it signals the opener. A verified
  // ACTIVE entry for this exact attempt is sufficient to resume /complete.
  // A different already-connected account must never consume the attempt.
  const verifiedPending = createMemo(() =>
    apps().flatMap((app) => {
      const row = pending(app.slug)
      return row &&
        app.connectionStatus === "connected" &&
        app.connections.some((c) => c.id === row.id && usable(c))
        ? [row.id]
        : []
    })
  )
  createEffect(
    () => ({ uid: user()?.uid, ids: verifiedPending() }),
    ({ uid, ids }) => {
      if (uid) for (const id of ids) markComposioAuthorizationReturned(uid, id)
    }
  )
  const busy = () =>
    verifiedPending().length > 0 ||
    apps().some(
      (a) =>
        pending(a.slug)?.authorizing ||
        (a.connectionStatus === "connecting" && !pending(a.slug)?.notFinished)
    )
  // A different active account cannot complete a pending sign-in.
  createEffect(
    () =>
      !bundle.isError() &&
      !bundle.isPending() &&
      !busy() &&
      !pending(GOOGLE_SUPER_SLUG) &&
      apps()[0]?.connectionStatus === "connected",
    (ready) => {
      if (ready) onConnected()
    }
  )
  return { bundle, apps, pending, busy }
}
