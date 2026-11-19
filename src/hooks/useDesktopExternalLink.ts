import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
import { isAuthPopupURL, isTrustedAppURL } from "../../desktop/security"

const externalLinkProtocols = new Set(["http:", "https:", "mailto:"])

export function useDesktopExternalURL(
  onFailure?: (url: string) => void
): (url: Pick<URL, "href" | "protocol" | "username" | "password">) => boolean {
  const t = useT()

  const openLink = async (url: string) => {
    const scope = getNotificationScopeRevision()
    try {
      await openURLForCurrentPlatform(url)
    } catch {
      if (scope !== getNotificationScopeRevision()) return
      if (onFailure) {
        onFailure(url)
        return
      }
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

  return (url) => {
    if (!isDesktopApp()) return false
    const appOrigin = window.location.origin
    if (
      !externalLinkProtocols.has(url.protocol) ||
      isTrustedAppURL(url.href, appOrigin) ||
      url.username ||
      url.password ||
      isAuthPopupURL(url.href, appOrigin)
    ) {
      return false
    }

    // The desktop popup guard cannot report a denied handoff to the renderer.
    void openLink(url.href)
    return true
  }
}

export function useDesktopExternalLink(
  onFailure?: (url: string) => void
): (event: MouseEvent) => boolean {
  const openURL = useDesktopExternalURL(onFailure)

  return (e) => {
    if (
      e.defaultPrevented ||
      !(
        (e.type === "click" && e.button === 0) ||
        (e.type === "auxclick" && e.button === 1)
      ) ||
      e.altKey ||
      !(e.target instanceof Element)
    ) {
      return false
    }

    const link = e.target.closest<HTMLAnchorElement>('a[href][target="_blank"]')
    // Desktop has no browser tabs/windows for modified or middle clicks. Use the same
    // checked handoff so a blocked URL still offers recovery. Web stays native.
    if (!link || !openURL(link)) return false
    e.preventDefault()
    return true
  }
}
