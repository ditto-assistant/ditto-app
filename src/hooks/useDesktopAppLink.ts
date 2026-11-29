import { useInRouter, useNavigate } from "@solidjs/router"
import { getAPIBaseURL, readDevAPIBaseURLFromSearch } from "@/lib/apiBase"
import {
  COMPOSIO_CALLBACK_PARAM,
  COMPOSIO_CONNECT_PARAM,
  normalizeConnectSlug,
} from "@/lib/composioConnectFlow"
import { isDesktopApp } from "@/lib/platform"
import { isWorkflowsPath, parsePathToView } from "@/lib/viewRoutes"

const productionAppOrigins = new Set([
  "https://app.heyditto.ai",
  "https://assistant.heyditto.ai",
])

function isSupportedPath(link: HTMLAnchorElement): boolean {
  const { pathname, search } = link
  const linkAPIBase = readDevAPIBaseURLFromSearch(search)
  // A different deployment selection is applied at startup, outside the router.
  if (linkAPIBase && linkAPIBase !== getAPIBaseURL()) return false
  if (/^\/companies\/join\/[^/]+\/?$/.test(pathname)) {
    return true
  }
  if (/^\/(?:settings|connections)\/apps\/?$/.test(pathname)) {
    const params = new URLSearchParams(search)
    const connect = params.getAll(COMPOSIO_CONNECT_PARAM)
    const sources = params.getAll("connectSource")
    // Composio review opens a panel with its own confirmation action.
    return (
      sources.length === 1 &&
      sources[0] === "composio" &&
      connect.length === 1 &&
      !!normalizeConnectSlug(connect[0]) &&
      !params.has(COMPOSIO_CALLBACK_PARAM)
    )
  }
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
