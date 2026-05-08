import { Route, Router } from "@solidjs/router"
import { lazy, Suspense } from "solid-js"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import Layout from "@/components/ui/Layout"

const Login = lazy(() => import("@/components/Login"))
const MCPOnboarding = lazy(() => import("@/screens/MCPOnboarding"))

/**
 * Hard-reload fallback for routes that aren't part of the MCP onboarding tree.
 * This shell only mounts when the user enters via /mcp* — if they navigate to
 * the main app surface from here, force a full page load so FullApp's heavier
 * provider tree (modals, conversation, threads, etc.) is actually present.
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
 * Lightweight app tree mounted only when the user enters at /mcp*.
 * Includes /login so the auth round-trip stays inside this minimal shell —
 * users come back to /mcp[/newkey] after sign-in without ever loading the
 * full app shell.
 */
const McpApp = () => (
  <Router>
    <Route
      path="/mcp"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <MCPOnboarding />
        </Suspense>
      )}
    />
    <Route
      path="/mcp/newkey"
      component={() => (
        <Suspense fallback={<FullScreenSpinner />}>
          <MCPOnboarding autoOpenCreate />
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

export default McpApp
