import { createSignal, onSettled } from "solid-js"
import { useMacComputeSync } from "@/hooks/useMacComputeSync"
import type { DesktopMacRunnerStatus } from "@/types/desktop"

/**
 * Headless Ditto Desktop background sync controller for Ditto Mac Compute.
 *
 * Keeps an opted-in, running `mac-runner` sidecar automatically enrolled and
 * heartbeating with `/api/v5/mac-compute/*` even while the Settings modal is
 * closed. Does nothing when the sidecar is not installed or disabled.
 */
export default function DesktopMacComputeController() {
  const api = window.dittoDesktop?.macRunner
  if (!api) return null

  const [status, setStatus] = createSignal<DesktopMacRunnerStatus>()

  onSettled(() => {
    let active = true
    void api.status().then(
      (res) => {
        if (active && res?.ok) setStatus(res.value)
      },
      () => {}
    )
    const off = api.onStatus((next) => {
      if (active) setStatus(next)
    })
    return () => {
      active = false
      off()
    }
  })

  useMacComputeSync({
    sidecarStatus: status,
    macRunnerApi: api,
    enabled: () => {
      const current = status()
      return Boolean(
        current &&
        current.supported &&
        current.installed &&
        current.consentValid &&
        (current.enabled || current.running)
      )
    },
  })

  return null
}
