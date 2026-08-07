// Early Firebase initialization - must be first to ensure auth state is ready ASAP
import "./lib/firebase"

import { render } from "solid-js/web"
import "./styles/global.css"
import App from "./App"
import { clearLegacyAppShellPreference } from "./lib/v2Shell"

// One-time housekeeping for anyone still carrying the retired `?shell=` pin.
clearLegacyAppShellPreference()

const root = document.getElementById("root")

if (!root) {
  throw new Error("Root element not found")
}

render(() => <App />, root)
