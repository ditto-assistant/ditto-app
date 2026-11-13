import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  Switch,
} from "solid-js"
import { useLocation } from "@solidjs/router"
import PageLoader from "@/components/ui/loading/PageLoader"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import type { JSX } from "@solidjs/web"
import { decideConsentGate, linkNamesOtherAPIBase } from "./consentGateDecision"

// Only an account that still owes consent ever opens it.
const WelcomeModal = lazy(() => import("./WelcomeModal"))

/**
 * Holds a page that mints an MCP credential or links a connector until the
 * signed-in account has accepted the current Terms of Service and the AI
 * processing notice (DITTO-2772).
 *
 * These pages are entered from outside the app (/mcp, /connect/*, an OAuth
 * consent, a device login, a claim link), so they never pass HomeScreen's
 * OnboardingGate. The step is the app's own: the welcome modal with consent and
 * a single Continue, recording both consents through useAcceptTerms. Nothing
 * under the gate renders until consent is known, so a /mcp/newkey visit cannot
 * open the key dialog first. A signed-out visitor sees the page, which signs
 * them in; the gate decides again once they are.
 *
 * `skip` leaves the page alone, for a page talking to a different backend than
 * this app's own (the OAuth consent page with a trusted `_api_base`): this
 * app's consent status would describe the wrong account record.
 */
export default function ConsentGate(props: {
  children: JSX.Element
  skip?: boolean
}) {
  const { user, isLoading } = useAuth()
  const tos = useTermsOfService()
  const ai = useAIDataConsent()
  // The account this gate already let through. A status refetch that is
  // briefly unknown must not unmount a page mid-flow (a half-typed key name,
  // an OAuth approval); a different account is decided afresh.
  const [openFor, setOpenFor] = createSignal<string | null>(null)

  const decision = createMemo(() => {
    if (props.skip) return "open" as const
    const current = user()
    const uid = current?.uid
    if (uid && openFor() === uid) return "open" as const
    return decideConsentGate({
      authLoading: isLoading(),
      signedIn: canAccessAuthenticatedRoutes(current),
      termsKnown: !!tos.status && !!tos.tos,
      termsAccepted: hasAcceptedCurrentTOS(tos.status, tos.tos, uid),
      termsError: !!tos.error,
      aiKnown: !ai.isLoading(),
      aiAccepted: ai.hasAccepted(),
    })
  })

  createEffect(
    () => ({
      decision: decision(),
      uid: user()?.uid ?? null,
      signedIn: canAccessAuthenticatedRoutes(user()),
    }),
    ({ decision, uid, signedIn }) => {
      if (decision === "open" && signedIn && uid) setOpenFor(uid)
    }
  )

  return (
    <Switch fallback={<PageLoader />}>
      <Match when={decision() === "open"}>{props.children}</Match>
      <Match when={decision() === "consent"}>
        <main class="flex-1 bg-background" data-testid="consent-gate" />
        <Loading fallback={<PageLoader />}>
          <WelcomeModal
            open
            needsTerms
            chat
            onDone={() => {
              const uid = user()?.uid
              if (uid) setOpenFor(uid)
            }}
          />
        </Loading>
      </Match>
    </Switch>
  )
}

/**
 * ConsentGate for a page whose link may name another backend (the OAuth
 * consent page's trusted `_api_base`), which it then leaves alone. The query
 * comes from the router's location: during a client-side navigation
 * `window.location` still describes the route being left.
 */
export function LinkedAPIConsentGate(props: { children: JSX.Element }) {
  const location = useLocation()
  return (
    <ConsentGate skip={linkNamesOtherAPIBase(location.search)}>
      {props.children}
    </ConsentGate>
  )
}
