import { configurePassivePreview } from "./passivePreview"
import "@/lib/firebase"
import { render } from "solid-js/web"
import "@/styles/global.css"

configurePassivePreview()
const params = new URL(location.href).searchParams
const route = params.get("route") || "/"
const destination = new URL(route, location.origin)
if (destination.origin === location.origin) {
  destination.searchParams.set("snapshotTheme", params.get("theme") || "dark")
  history.replaceState(null, "", destination.pathname + destination.search)
}
const root = document.getElementById("root")!
if (import.meta.env.VITE_SIMULATOR === "true") {
  try {
    const { default: App } = await import("@/App")
    render(() => <App />, root)
  } catch {
    const error = document.createElement("div")
    error.dataset.catalogError = ""
    error.textContent = "Failed to load app"
    root.replaceChildren(error)
  }
} else root.textContent = "Catalog simulator required"
