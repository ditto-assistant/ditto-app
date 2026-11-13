import {
  createEffect,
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
import {
  type ConsentGateDecision,
  decideConsentGate,
  linkNamesOtherAPIBase,
} from "./consentGateDecision"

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
  const [decision, setDecision] = createSignal<ConsentGateDecision>("wait")
  // The account this gate already let through. A status refetch that is
  // briefly unknown must not unmount a page mid-flow (a half-typed key name,
  // an OAuth approval); a different account is decided afresh.
  let openFor: string | null = null

  // Decides only in an effect, like OnboardingGate. Reading the consent
  // queries during render suspends the route's Loading boundary, which
  // remounts this gate, and every mount refetches the Terms status
  // (refetchOnMount "always"): the page sat on a loader refetching forever
  // (seen on the PR preview).
  createEffect(
    () => {
      const current = user()
      const uid = current?.uid ?? null
      const signedIn = canAccessAuthenticatedRoutes(current)
      const next: ConsentGateDecision = props.skip
        ? "open"
        : decideConsentGate({
            authLoading: isLoading(),
            signedIn,
            termsKnown: !!tos.status && !!tos.tos,
            termsAccepted: hasAcceptedCurrentTOS(
              tos.status,
              tos.tos,
              uid ?? undefined
            ),
            termsError: !!tos.error,
            aiKnown: !ai.isLoading(),
            aiAccepted: ai.hasAccepted(),
          })
      return { next, uid, signedIn, skipped: !!props.skip }
    },
    ({ next, uid, signedIn, skipped }) => {
      // Only an open the consent decision produced is remembered: a skipped
      // page that later talks to this app's own backend must be decided.
      if (!skipped && uid && openFor === uid) {
        setDecision("open")
        return
      }
      if (!skipped && next === "open" && signedIn && uid) openFor = uid
      setDecision(next)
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
              openFor = user()?.uid ?? null
              setDecision("open")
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
