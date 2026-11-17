import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
import { isAuthPopupURL } from "../../desktop/security"

export function useDesktopExternalLink(): (event: MouseEvent) => Promise<void> {
  const t = useT()

  return async (e) => {
    if (
      !isDesktopApp() ||
      e.defaultPrevented ||
      e.button !== 0 ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      !(e.target instanceof Element)
    ) {
      return
    }

    const link = e.target.closest<HTMLAnchorElement>('a[href][target="_blank"]')
    const appOrigin = window.location.origin
    if (
      !link ||
      (link.protocol !== "http:" && link.protocol !== "https:") ||
      link.origin === appOrigin ||
      link.username ||
      link.password ||
      isAuthPopupURL(link.href, appOrigin)
    ) {
      return
    }

    // The desktop popup guard cannot report a denied handoff to the renderer.
    e.preventDefault()
    const url = link.href
    const scope = getNotificationScopeRevision()
    try {
      await openURLForCurrentPlatform(url)
    } catch {
      if (scope !== getNotificationScopeRevision()) return
      toast.error(t(msg("Couldn't open this link.")), {
        retention: "transient",
        action: {
          label: t(msg("Copy link")),
          onClick: async () => {
            if (scope !== getNotificationScopeRevision()) return
            const copied = await copyTextToClipboard(url)
            if (scope !== getNotificationScopeRevision()) return
            if (copied) toast.success(t(msg("Link copied")))
            else
              toast.error(t(msg("Failed to copy to clipboard")), {
                retention: "transient",
              })
          },
        },
      })
    }
  }
}
