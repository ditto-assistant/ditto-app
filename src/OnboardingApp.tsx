import { Route, Router } from "@solidjs/router"
import { lazy, Suspense } from "solid-js"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import Layout from "@/components/ui/Layout"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"

const Login = lazy(() => import("@/components/Login"))
const MCPSettings = lazy(() => import("@/screens/MCPSettings"))
const OpenClawConnect = lazy(() => import("@/screens/OpenClawConnect"))
const HermesConnect = lazy(() => import("@/screens/HermesConnect"))
const ClaudeConnect = lazy(() => import("@/screens/ClaudeConnect"))
const OpenRouterConnect = lazy(() => import("@/screens/OpenRouterConnect"))
const SlackLinkScreen = lazy(() => import("@/screens/SlackLinkScreen"))
const ConnectorOAuthCallback = lazy(
  () => import("@/screens/ConnectorOAuthCallback")
)
const DiscordLinkScreen = lazy(() => import("@/screens/DiscordLinkScreen"))

/**
 * Hard-reload fallback for routes that aren't part of this onboarding tree.
 * The shell only mounts when the user enters at /mcp* or /connect/* — if
 * they navigate to the main app surface from here, force a full page load
 * so FullApp's heavier provider tree (modals, conversation, threads, etc.)
 * is actually present.
 */
const HardReloadFallback = () => {
  if (typeof window !== "undefined") {
    window.location.assign(
      window.location.pathname + window.location.search + window.location.hash
    )
  }
  return <FullScreenSpinner />
}

/**
 * Lightweight app tree mounted only when the user enters at /mcp* or
 * /connect/*. Includes /login so the auth round-trip stays inside this
 * minimal shell — users come back to their entry route after sign-in
 * without ever loading the full app shell.
 */
const OnboardingApp = () => (
  <Router>
    <Route
      path="/mcp"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <MCPSettings />
        </Suspense>
      )}
    />
    <Route
      path="/mcp/newkey"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <MCPSettings autoOpenCreate />
        </Suspense>
      )}
    />
    <Route
      path="/connect/openclaw"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <OpenClawConnect />
        </Suspense>
      )}
    />
    <Route
      path="/connect/hermes"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <HermesConnect />
        </Suspense>
      )}
    />
    <Route
      path="/connect/claude"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <ClaudeConnect />
        </Suspense>
      )}
    />
    <Route
      path="/connect/openrouter"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <OpenRouterConnect />
        </Suspense>
      )}
    />
    {/*
     * The Slack account-link screen is entered at /connect/slack-link (the URL
     * the bot DMs). It MUST be registered here: App.tsx routes every /connect/*
     * path to this onboarding shell, so if the route lived only in FullApp it
     * would fall through to the `*` HardReloadFallback below and hard-reload the
     * same URL forever (a flickering, never-loading page). Wrapped in
     * AuthenticatedRoute so a signed-out visitor round-trips through /login
     * (which also lives in this shell) and returns here to finish linking.
     */}
    <Route
      path="/connect/slack-link"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <AuthenticatedRoute>
            <SlackLinkScreen />
          </AuthenticatedRoute>
        </Suspense>
      )}
    />
    {/* Chat-connector OAuth callback (Slack sync et al): the provider redirects
     * here from OUTSIDE the app, so like the link routes above it must resolve
     * in this shell or /connect/* falls through to HardReloadFallback and
     * loops. AuthenticatedRoute so a session-expired callback round-trips
     * through /login and still completes the exchange. */}
    <Route
      path="/connect/oauth/:provider"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <AuthenticatedRoute>
            <ConnectorOAuthCallback />
          </AuthenticatedRoute>
        </Suspense>
      )}
    />
    {/* Same for Discord: the bot sends /connect/discord-link privately, so it is
     * entered from outside the app and must resolve in this shell for the same
     * reason as the Slack route above. */}
    <Route
      path="/connect/discord-link"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <AuthenticatedRoute>
            <DiscordLinkScreen />
          </AuthenticatedRoute>
        </Suspense>
      )}
    />
    <Route
      path={["/login", "/signup"]}
      component={() => (
        <Layout class="login-layout">
          <Suspense fallback={<FullScreenSpinner />}>
            <Login />
          </Suspense>
        </Layout>
      )}
    />
    <Route path="*" component={HardReloadFallback} />
  </Router>
)

export default OnboardingApp
