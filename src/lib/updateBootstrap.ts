import { isDesktopApp } from "@/lib/platform"
import { installImageRetry } from "@/lib/retryBrokenImages"
import { initUpdateService } from "@/lib/updateService"

interface UpdateBootstrapOptions {
  initUpdateServiceFn?: typeof initUpdateService
  isDesktopAppFn?: typeof isDesktopApp
  isDev?: boolean
}

export function shouldBootstrapUpdateService({
  isDesktopAppFn = isDesktopApp,
}: Pick<UpdateBootstrapOptions, "isDesktopAppFn"> = {}): boolean {
  return typeof window !== "undefined" && !isDesktopAppFn()
}

export function bootstrapUpdateService({
  initUpdateServiceFn = initUpdateService,
  isDesktopAppFn = isDesktopApp,
  isDev = import.meta.env.DEV,
}: UpdateBootstrapOptions = {}): void {
  if (!shouldBootstrapUpdateService({ isDesktopAppFn })) return

  // Clear any existing service workers that might be causing cache loops in dev.
  if ("serviceWorker" in navigator && isDev) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister()
        console.log("Unregistered service worker to break cache loop")
      }
    })
    return
  }

  // Not deferred: another window's update can drop this window's images before
  // the idle callback below runs (src/lib/retryBrokenImages.ts).
  installImageRetry()

  // Use requestIdleCallback to defer until browser is idle.
  // Falls back to setTimeout for browsers without requestIdleCallback.
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initUpdateServiceFn()
  })
}
