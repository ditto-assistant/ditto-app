import { createRouter, useLocation } from "@solidjs/router"
import { lazy, Loading, onSettled } from "solid-js"
import { markAppBooted } from "@/lib/updateService"
import PageLoader from "@/components/ui/loading/PageLoader"
import Layout from "@/components/ui/Layout"
import ConsentGate from "@/components/onboarding/ConsentGate"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { AIDataConsentProvider } from "@/hooks/useAIDataConsent"
import { ProfileNameSync } from "@/hooks/useProfileNameSync"

const TermsConsentRequest = lazy(() => import("@/screens/TermsConsentRequest"))
const Login = lazy(() => import("@/components/Login"))
const AuthAction = lazy(() => import("@/screens/AuthAction"))
const MCPSettings = lazy(() => import("@/screens/MCPSettings"))
const OpenClawConnect = lazy(() => import("@/screens/OpenClawConnect"))
const HermesConnect = lazy(() => import("@/screens/HermesConnect"))
const ClaudeConnect = lazy(() => import("@/screens/ClaudeConnect"))
const SlackLinkScreen = lazy(() => import("@/screens/SlackLinkScreen"))
const ConnectorOAuthCallback = lazy(
  () => import("@/screens/ConnectorOAuthCallback")
)
const DiscordLinkScreen = lazy(() => import("@/screens/DiscordLinkScreen"))
const DesktopSignInHandoff = lazy(
  () => import("@/screens/DesktopSignInHandoff")
)
const BittensorApprove = lazy(() => import("@/screens/BittensorApprove"))

/**
 * Hard-reload fallback for routes that aren't part of this onboarding tree.
 * The shell only mounts when the user enters at /mcp* or /connect/* — if
 * they navigate to the main app surface from here, force a full page load
 * so FullApp's heavier provider tree (modals, conversation, threads, etc.)
 * is actually present.
 *
 * The target MUST come from the router's own location, not `window.location`.
 * A client-side `navigate("/")` renders the matched route (this `*` fallback)
 * before the browser URL is committed, so reading `window.location` here gets
 * the route we are leaving and hard-loads it again. That turned every
 * "finished, take me back to the app" hand-off in this shell into a reload of
 * the entry URL — and because those entry URLs carry SINGLE-USE credentials
 * (the OAuth callback's `?code`, the account-link `?token`), the second load
 * found them spent and showed "couldn't finish connecting" / "link already
 * used" on top of a connection the backend had already created successfully.
 * Only leaving the app cleared it, since the error screen is what every reload
 * of that URL now produces.
 */
export const HardReloadFallback = () => {
  const location = useLocation()
  // A side effect, not render output: assigning during render is what made the
  // stale read above so easy to introduce.
  onSettled(() => {
    const target = location.pathname + location.search + location.hash
    const current =
      window.location.pathname + window.location.search + window.location.hash
    // Self-assign would spin forever (a flickering, never-loading page). That
    // only happens for a /mcp*|/connect/* URL this shell has no route for, and
    // the full app tree is the one that can render it — so send them home.
    window.location.assign(target === current ? "/" : target)
  })
  return <PageLoader />
}

/**
 * Lightweight app tree mounted only when the user enters at /mcp* or
 * /connect/*. Includes /login so the auth round-trip stays inside this
 * minimal shell — users come back to their entry route after sign-in
 * without ever loading the full app shell.
 *
 * Every route that can mint an MCP key or link a connector sits behind
 * ConsentGate: this shell never passes HomeScreen's OnboardingGate, so it
 * collects the Terms and AI processing consent itself (DITTO-2772). The
 * desktop sign-in handoff does not: it never signs this browser in, and the
 * desktop app it hands the credential to runs the full app and its gate.
 */
const OnboardingRouter = createRouter({
  routes: [
    {
      path: "/mcp",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <ConsentGate>
            <MCPSettings />
          </ConsentGate>
        </Loading>
      ),
    },

    /*
     * The agent consent path's link (DITTO-2772): `heyditto consent` or the
     * request_consent MCP tool hands it to the account's owner. Signed in and
     * past the consent step, the page tells the waiting agent.
     */
    {
      path: "/mcp/consent",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <AuthenticatedRoute>
            <ConsentGate>
              <TermsConsentRequest />
            </ConsentGate>
          </AuthenticatedRoute>
        </Loading>
      ),
    },

    {
      path: "/mcp/newkey",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <ConsentGate>
            <MCPSettings autoOpenCreate />
          </ConsentGate>
        </Loading>
      ),
    },

    {
      path: "/connect/openclaw",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <ConsentGate>
            <OpenClawConnect />
          </ConsentGate>
        </Loading>
      ),
    },

    {
      path: "/connect/hermes",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <ConsentGate>
            <HermesConnect />
          </ConsentGate>
        </Loading>
      ),
    },

    {
      path: "/connect/claude",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <ConsentGate>
            <ClaudeConnect />
          </ConsentGate>
        </Loading>
      ),
    },

    /*
     * The Slack account-link screen is entered at /connect/slack-link (the URL
     * the bot DMs). It MUST be registered here: App.tsx routes every /connect/*
     * path to this onboarding shell, so if the route lived only in FullApp it
     * would fall through to the `*` HardReloadFallback below and hard-reload the
     * same URL forever (a flickering, never-loading page). Wrapped in
     * AuthenticatedRoute so a signed-out visitor round-trips through /login
     * (which also lives in this shell) and returns here to finish linking.
     */

    {
      path: "/connect/slack-link",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <AuthenticatedRoute>
            <ConsentGate>
              <SlackLinkScreen />
            </ConsentGate>
          </AuthenticatedRoute>
        </Loading>
      ),
    },

    /* Chat-connector OAuth callback (Slack sync et al): the provider redirects
     * here from OUTSIDE the app, so like the link routes above it must resolve
     * in this shell or /connect/* falls through to HardReloadFallback and
     * loops. AuthenticatedRoute so a session-expired callback round-trips
     * through /login and still completes the exchange. */

    {
      path: "/connect/oauth/:provider",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <AuthenticatedRoute>
            <ConsentGate>
              <ConnectorOAuthCallback />
            </ConsentGate>
          </AuthenticatedRoute>
        </Loading>
      ),
    },

    /* Same for Discord: the bot sends /connect/discord-link privately, so it is
     * entered from outside the app and must resolve in this shell for the same
     * reason as the Slack route above. */

    {
      path: "/connect/discord-link",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <AuthenticatedRoute>
            <ConsentGate>
              <DiscordLinkScreen />
            </ConsentGate>
          </AuthenticatedRoute>
        </Loading>
      ),
    },

    /* Opened by the desktop app in the default browser for social sign-in.
     * Deliberately not behind AuthenticatedRoute: it never signs this browser
     * in, it only hands a credential back to the desktop app. Desktop 3.5.3
     * opens the older /connect/desktop-google path. */

    {
      path: ["/oauth/desktop-sign-in", "/connect/desktop-google"],
      component: () => (
        <Loading fallback={<PageLoader />}>
          <DesktopSignInHandoff />
        </Loading>
      ),
    },

    /* Opened by the desktop app in the system browser to approve Sign in
     * with Bittensor with the wallet extension that lives there (DITTO-2803).
     * Not behind AuthenticatedRoute: it signs nothing in here; the desktop
     * app redeems the session with its own verifier. */

    {
      path: "/oauth/bittensor",
      component: () => (
        <Loading fallback={<PageLoader />}>
          <BittensorApprove />
        </Loading>
      ),
    },

    {
      path: ["/login", "/signup", "/auth/openai/callback"],
      component: () => (
        <Layout class="login-layout">
          <Loading fallback={<PageLoader />}>
            <Login />
          </Loading>
        </Layout>
      ),
    },

    {
      path: "/auth/action",
      component: () => (
        <Layout class="login-layout">
          <Loading fallback={<PageLoader />}>
            <AuthAction />
          </Loading>
        </Layout>
      ),
    },

    { path: "*", component: HardReloadFallback },
  ],
})

const OnboardingApp = () => {
  // The slim shell renders too, so it must report a healthy boot as well —
  // otherwise the update service's boot watchdog would treat an /mcp or
  // /connect session as a build that failed to start.
  onSettled(markAppBooted)
  // The consent step under ConsentGate records AI consent through this
  // provider; FullApp mounts its own.
  return (
    <AIDataConsentProvider>
      <ProfileNameSync />
      <OnboardingRouter />
    </AIDataConsentProvider>
  )
}

export default OnboardingApp
