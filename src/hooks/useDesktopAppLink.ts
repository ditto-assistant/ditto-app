import { useInRouter, useNavigate } from "@solidjs/router"
import { isDesktopApp } from "@/lib/platform"
import { isWorkflowsPath, parsePathToView } from "@/lib/viewRoutes"

const productionAppOrigins = new Set([
  "https://app.heyditto.ai",
  "https://assistant.heyditto.ai",
])

function isSupportedPath(link: HTMLAnchorElement): boolean {
  const { pathname, search } = link
  return (
    /^\/chat(?:\/[^/]+)?\/?$/.test(pathname) ||
    /^\/talk\/[^/]+(?:\/[^/]+)?\/?$/.test(pathname) ||
    isWorkflowsPath(pathname) ||
    (/^\/files(?:\/[^/]+)?\/?$/.test(pathname) &&
      !!parsePathToView(pathname, search).artifactId?.trim())
  )
}

/** Follow supported links through the signed-in Desktop router and its leave guard. */
export function useDesktopAppLink(): (event: MouseEvent) => boolean {
  const navigate = isDesktopApp() && useInRouter() ? useNavigate() : undefined

  return (event) => {
    if (
      !navigate ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    ) {
      return false
    }

    const link = event.target.closest<HTMLAnchorElement>("a[href]")
    const { origin, protocol } = window.location
    if (
      !link ||
      link.protocol !== protocol ||
      (link.origin !== origin &&
        !(
          productionAppOrigins.has(origin) &&
          productionAppOrigins.has(link.origin)
        )) ||
      link.username ||
      link.password ||
      !isSupportedPath(link)
    ) {
      return false
    }

    event.preventDefault()
    navigate(link.pathname + link.search + link.hash)
    return true
  }
}
