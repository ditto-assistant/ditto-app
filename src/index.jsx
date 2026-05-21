// Early Firebase initialization - must be first to ensure auth state is ready ASAP
import "./lib/firebase"

import { render } from "solid-js/web"
import "./styles/global.css"
import App from "./App"

const root = document.getElementById("root")

if (!root) {
  throw new Error("Root element not found")
}

render(() => <App />, root)

// Boot perf marker — paired with the `ditto:boot:prepaint` mark in
// index.html so cold-load measurements (custom harness or perf tooling)
// can compute pre-paint → app-mounted duration without relying on
// vendor-specific TTI heuristics.
try {
  performance.mark("ditto:boot:rendered")
  performance.measure(
    "ditto:boot:render-duration",
    "ditto:boot:prepaint",
    "ditto:boot:rendered"
  )
} catch (_) {
  /* performance API may be unavailable in some webviews */
}
