import { createEffect, createMemo, onCleanup } from "solid-js"
import { FLAG_DESKTOP_MACHINE_CHAT_CONNECTORS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeaturesCurrent } from "@/hooks/useFeatures"
import {
  refreshMachineConnectorGrants,
  watchMachineConnectorAccess,
} from "./machineConnectors"

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 60_000]

/**
 * Reports `desktop_machine_chat_connectors` to Ditto Desktop and keeps the
 * renderer's view of per-account connector grants current.
 *
 * The flag is sent only once `/api/v5/features` has answered for the active
 * account, so an offline launch never flips an enforced machine mode off. The
 * shell persists the value, so enforcement holds from the next cold start
 * before the renderer loads.
 */
export default function DesktopMachineConnectorsController() {
  const api = window.dittoDesktop?.channels
  if (!api?.connectorGrantsSetEnabled) return null
  const { user, accountSessions } = useAuth()
  const featuresCurrent = useFeaturesCurrent()
  const machineMode = useFeature(FLAG_DESKTOP_MACHINE_CHAT_CONNECTORS)

  onCleanup(watchMachineConnectorAccess())

  const signedInUids = createMemo(() => {
    const uids = accountSessions()
      .map((account) => account.uid)
      .filter((uid): uid is string => !!uid)
    const active = user()?.uid
    if (active && !uids.includes(active)) uids.push(active)
    return uids.sort().join("\n")
  })

  createEffect(signedInUids, (joined) => {
    void refreshMachineConnectorGrants(joined ? joined.split("\n") : [])
  })

  const target = createMemo(() => {
    const uid = user()?.uid
    if (!uid || !featuresCurrent()) return null
    return machineMode() ? "on" : "off"
  })

  createEffect(target, (value) => {
    if (!value) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const enabled = value === "on"
    const attempt = (index: number) => {
      if (disposed) return
      void Promise.resolve(api.connectorGrantsSetEnabled!(enabled))
        .then((res) => {
          if (disposed) return
          if (res?.enabled === enabled) {
            void refreshMachineConnectorGrants()
            return
          }
          throw new Error("not applied")
        })
        .catch(() => {
          if (disposed) return
          const delay =
            RETRY_DELAYS_MS[Math.min(index, RETRY_DELAYS_MS.length - 1)]
          timer = setTimeout(() => attempt(index + 1), delay)
        })
    }
    attempt(0)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  })

  return null
}
