import { createEffect, createSignal, type Accessor } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { msg } from "@/i18n"
import type {
  DesktopCapabilitiesBridge,
  DesktopVideoStudioStatus,
} from "@/types/desktopCapabilities"

/** The Desktop bridge when this build exposes Video Studio, else undefined. */
export function videoStudioBridge(): DesktopCapabilitiesBridge | undefined {
  if (typeof window === "undefined") return undefined
  const api = window.dittoDesktop?.capabilities
  return api?.videoStudioStatus ? api : undefined
}

export interface VideoStudioStatusHandle {
  status: Accessor<DesktopVideoStudioStatus | undefined>
  /** True when the last read failed and nothing newer replaced it. */
  failed: Accessor<boolean>
  refresh: () => Promise<void>
  /** Adopts a status a mutation returned, for the current account only. */
  adopt: (uid: string, next: DesktopVideoStudioStatus) => void
}

/**
 * Video Studio status for the signed-in account. Cleared when the account
 * changes; a late answer for a previous account is dropped.
 */
export function createVideoStudioStatus(): VideoStudioStatusHandle {
  const { user } = useAuth()
  const uid = () => user()?.uid
  const [status, setStatus] = createSignal<DesktopVideoStudioStatus>()
  const [failed, setFailed] = createSignal(false)

  const refresh = async () => {
    const account = uid()
    const api = videoStudioBridge()
    if (!account || !api?.videoStudioStatus) return
    try {
      const result = await api.videoStudioStatus(account)
      if (uid() !== account) return
      if (result.ok) {
        setStatus(result.value)
        setFailed(false)
      } else setFailed(true)
    } catch {
      if (uid() === account) setFailed(true)
    }
  }

  createEffect(uid, (account) => {
    setStatus(undefined)
    setFailed(false)
    if (account) void refresh()
  })

  return {
    status,
    failed,
    refresh,
    adopt: (account, next) => {
      if (uid() === account) setStatus(next)
    },
  }
}

export type VideoStudioDependencyName = NonNullable<
  DesktopVideoStudioStatus["dependencies"]
>[number]["name"]

/** Display names for the local tools, in the user's terms. */
export const DEPENDENCY_LABELS: Record<
  VideoStudioDependencyName,
  ReturnType<typeof msg>
> = {
  "video-engine": msg("Video engine"),
  uv: msg("uv"),
  ffmpeg: msg("ffmpeg"),
  chromium: msg("Playwright Chromium"),
  omnisynth: msg("OmniSynth"),
}
