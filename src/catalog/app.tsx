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
  const { default: App } = await import("@/App")
  render(() => <App />, root)
} else root.textContent = "Catalog simulator required"
