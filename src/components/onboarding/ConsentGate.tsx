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
  // The account this gate has decided for. Once decided, an unknown status
  // never sends it back to the loader: the consent step's own Terms hook
  // refetches on mount (refetchOnMount "always"), an unaccepted status reads
  // as unknown while it refetches, and going back to "wait" unmounted the
  // step, whose next mount refetched again. On the PR preview that looped
  // every ~400 ms with the page stuck on a loader. Like OnboardingGate, the
  // gate decides once per account and only moves forward (to "open").
  let decidedFor: string | null = null

  // Decides in an effect, like OnboardingGate, so no query read can suspend
  // the route's Loading boundary.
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
      // A skipped page is remembered as nothing: once it talks to this app's
      // own backend it must be decided from scratch.
      if (skipped) {
        setDecision(next)
        return
      }
      if (uid && openFor === uid) {
        setDecision("open")
        return
      }
      if (next === "open" && signedIn && uid) openFor = uid
      if (next === "wait" && uid && decidedFor === uid) return
      decidedFor = next === "wait" ? null : uid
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
