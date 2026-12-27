// Must stay the first import: index.html's boot guard uses it to tell a bundle
// that never loaded from one that loaded and failed to render (DITTO-2475).
import "./lib/bootMarker"
// Early Firebase initialization - must be first to ensure auth state is ready ASAP
import "./lib/firebase"

// Dev/simulator devtools (solid-pulse panel + bridge, Solid Query adapter,
// scenario simulator, `ditto.*` command mirror). Awaited so Solid's dev hooks
// see the very first mounts. Both conditions are build-time constants, so
// production builds drop this branch and never emit the chunk.
if (import.meta.env.DEV || import.meta.env.VITE_SIMULATOR_DEVTOOLS === "true") {
  await import("./devtools/initDevtools")
}

import { render } from "@solidjs/web"
// The cascade production has always shipped: these three before global.css and
// app.css, whose rules override some of theirs.
import "./components/brand/brand.css"
import "./components/WhatsNew/WhatsNew.css"
import "./components/ui/context-menu/context-menu.css"
import "./styles/global.css"
import App from "./App"
import { getBuildAPIBaseURL } from "./lib/apiBase"
import { canonicalPreviewAppURL } from "./lib/previewEnvironment"
import { clearLegacyAppShellPreference } from "./lib/shell"
import { captureWebPushLaunchTap } from "./lib/webPush"

const canonicalPreviewURL = canonicalPreviewAppURL(
  new URL(window.location.href),
  getBuildAPIBaseURL()
)

if (canonicalPreviewURL) {
  window.location.replace(canonicalPreviewURL)
} else {
  // One-time housekeeping for anyone still carrying the retired `?shell=` pin.
  clearLegacyAppShellPreference()
  // Before the router reads the URL: a tapped alert's text must not linger in it.
  captureWebPushLaunchTap()

  const root = document.getElementById("root")

  if (!root) {
    throw new Error("Root element not found")
  }

  render(() => <App />, root)
}
