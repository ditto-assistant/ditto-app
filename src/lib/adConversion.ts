import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isAnalyticsSuppressed } from "@/lib/analytics"

const SITE = "https://heyditto.ai"
const result = z.object({
  campaign: z.string().max(120),
  creative: z.string().max(120),
  signupMs: z.number().int().positive(),
  paid: z.boolean(),
})

function enabled() {
  try {
    return (
      import.meta.env.PROD &&
      ["https://assistant.heyditto.ai", "https://app.heyditto.ai"].includes(
        window.location.origin
      ) &&
      !navigator.webdriver &&
      !isAnalyticsSuppressed() &&
      document.cookie
        .split(";")
        .some((cookie) => cookie.trim() === "ditto_x_pending=1")
    )
  } catch {
    return false
  }
}

// This first-party flag is a hint only. The marketing origin rechecks its
// private opt-in and the original ad before it can load a sandboxed pixel.
export function observeAdConversion(uid: string) {
  if (!uid || !enabled()) return
  let disposed = false
  let pending = false
  let frame: HTMLIFrameElement | undefined
  let removeTimer: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  const remove = () => {
    frame?.remove()
    frame = undefined
    clearTimeout(removeTimer)
  }
  const check = async () => {
    if (disposed || pending || document.hidden || !enabled()) return
    pending = true
    try {
      const data = await fetchDittoAPIOrThrow(
        "/api/v5/onboarding/ad-conversion",
        z.union([result, z.object({}).strict()]),
        { cache: "no-store", expectedUserID: uid }
      )
      if (disposed || !enabled() || !("campaign" in data)) return
      remove()
      const bridge = document.createElement("iframe")
      frame = bridge
      bridge.hidden = true
      bridge.referrerPolicy = "no-referrer"
      bridge.src = SITE + "/x-measure"
      bridge.onload = () => {
        if (disposed || frame !== bridge || !enabled()) return
        bridge.contentWindow?.postMessage(
          { type: "ditto-x-result", ...data },
          SITE
        )
      }
      document.body.appendChild(bridge)
      removeTimer = setTimeout(remove, 25000)
    } catch {
      // Offline, an older API or an unready account cannot interrupt signup.
    } finally {
      pending = false
      clearTimeout(timer)
      if (!disposed && enabled()) {
        const delay = [5000, 15000, 60000, 120000][attempt++] ?? 300000
        timer = setTimeout(check, delay)
      }
    }
  }
  const resume = () => {
    if (!enabled()) remove()
    else if (!document.hidden && !frame) void check()
  }
  window.addEventListener("focus", resume)
  document.addEventListener("visibilitychange", resume)
  void check()
  return () => {
    disposed = true
    clearTimeout(timer)
    remove()
    window.removeEventListener("focus", resume)
    document.removeEventListener("visibilitychange", resume)
  }
}
