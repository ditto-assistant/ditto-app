import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { signedOutSpaceDestination } from "@/lib/spaceLink"
import type { JSX } from "@solidjs/web"

/**
 * Whether anyone has been signed in since this page loaded. The page a visitor
 * opened while signed out is a link they followed; the page still open when
 * someone signs out is not, and may belong to the previous account.
 */
let signedInSincePageLoad = false

/** For tests, which share one page. */
export function resetSignedInSincePageLoad(): void {
  signedInSincePageLoad = false
}

/** An opened link that is worth returning to after sign-in (DITTO-3981). */
function openedLink(pathname: string, search: string): boolean {
  if (signedInSincePageLoad) return false
  // Sign-in already ends on the main chat. "//host" is another site.
  if (pathname === "/" || pathname.startsWith("//")) return false
  return !/^\/chat\/?$/.test(pathname) || search !== ""
}

type AuthenticatedRouteProps = {
  children: JSX.Element
  preserveRedirect?: boolean
  /**
   * Where signed-out visitors land. Defaults to /login; funnel entry points
   * (e.g. the CLI's /device page) pass "/signup" so a brand-new visitor sees
   * the create-account card with one-tap providers first.
   */
  signedOutPath?: "/login" | "/signup"
}

export default function AuthenticatedRoute(props: AuthenticatedRouteProps) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // SolidJS: createEffect auto-tracks reactive dependencies (signals called inside)
  // No deps array needed - signals must be called as functions
  createEffect(
    () => ({
      loading: isLoading(),
      currentUser: user(),
      pathname: location.pathname,
      search: location.search,
      signedOutPath: props.signedOutPath,
      preserveRedirect: props.preserveRedirect,
    }),
    ({
      loading,
      currentUser,
      pathname,
      search,
      signedOutPath,
      preserveRedirect,
    }) => {
      if (loading) return
      if (canAccessAuthenticatedRoutes(currentUser)) {
        signedInSincePageLoad = true
      } else {
        const reason = currentUser
          ? "email-verification-required"
          : "signed-out"
        // An unverified account already exists: always go to sign-in, never to
        // the create-account card, regardless of the route's funnel preference.
        const target = currentUser || !signedOutPath ? "/login" : signedOutPath
        // Transactional emails land on these settings surfaces. Keep their
        // destination through signup/login even when ordinary app paths are
        // discarded after logout.
        const invitationDestination =
          /^\/settings\/(friends|companies)\/?$/.test(pathname)
        // /connections and /customize are retired Customize prefixes that
        // older emails and notices still use (DITTO-2472).
        const connectorDestination =
          (/^\/(?:settings\/apps|connections(?:\/apps)?|customize\/apps)\/?$/.test(
            pathname
          ) &&
            new URLSearchParams(search).has("connect")) ||
          // A lapsed MCP sign-in's notice (DITTO-1639).
          (/^\/(?:settings|connections|customize)\/mcp\/?$/.test(pathname) &&
            new URLSearchParams(search).has("reconnect"))
        // To-do links come from notifications and name a Space or an issue.
        const todoDestination = /^\/todos\/?$/.test(pathname)
        if (
          preserveRedirect === false &&
          !todoDestination &&
          !invitationDestination &&
          !connectorDestination &&
          !openedLink(pathname, search)
        ) {
          // A Space link (FB-114) keeps only its Space through sign-in.
          const space = signedOutSpaceDestination(search)
          navigate(
            space
              ? `${target}?authReason=${reason}&redirect=${encodeURIComponent(space)}`
              : `${target}?authReason=${reason}`
          )
          return
        }
        // Preserve the full target URL (e.g. /agent/claim?t=...) so Login can
        // return here after sign-in — otherwise tokens in the query are lost.
        const redirect = encodeURIComponent(pathname + search)
        navigate(`${target}?authReason=${reason}&redirect=${redirect}`)
      }
    }
  )

  return props.children
}
