import { configurePassivePreview } from "./passivePreview"
import "@/lib/firebase"
import { render } from "solid-js/web"
import "@/styles/global.css"

configurePassivePreview()
const params = new URL(location.href).searchParams
const route = params.get("route") || "/"
const requestedDestination = new URL(route, location.origin)
const destination =
  requestedDestination.origin === location.origin
    ? requestedDestination
    : new URL("/", location.origin)
destination.searchParams.set("snapshotTheme", params.get("theme") || "dark")
history.replaceState(null, "", destination.pathname + destination.search)
const root = document.getElementById("root")!
if (import.meta.env.VITE_SIMULATOR === "true") {
  try {
    const { default: App } = await import("@/App")
    render(() => <App />, root)
  } catch (cause) {
    console.error("Catalog app failed to load", cause)
    const error = document.createElement("div")
    error.dataset.catalogError = ""
    error.textContent = "Failed to load app"
    root.replaceChildren(error)
  }
} else {
  const error = document.createElement("div")
  error.dataset.catalogError = ""
  error.textContent = "Catalog simulator required"
  root.replaceChildren(error)
}
