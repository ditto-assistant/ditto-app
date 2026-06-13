import { Route, Router } from "@solidjs/router"
import { lazy, Suspense } from "solid-js"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import Layout from "@/components/ui/Layout"

const Login = lazy(() => import("@/components/Login"))
const MCPSettings = lazy(() => import("@/screens/MCPSettings"))
const OpenClawConnect = lazy(() => import("@/screens/OpenClawConnect"))
const HermesConnect = lazy(() => import("@/screens/HermesConnect"))
const ClaudeConnect = lazy(() => import("@/screens/ClaudeConnect"))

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
      path="/login"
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
