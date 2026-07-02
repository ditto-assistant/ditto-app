import { useSearchParams } from "@solidjs/router"
import { createEffect, untrack } from "solid-js"
import { selectedKgAlias, setSelectedKgAlias } from "@/hooks/useHomeScreen"

// GraphUrlSync keeps the active knowledge graph in the URL (?graph=) in lock-step
// with the selectedKgAlias signal that every surface reads. Mounted once inside the
// <Router>. Behavior:
//   - ?graph=<alias>  → that graph (e.g. ?graph=feedback-triager)
//   - ?graph=main / absent → the user's main KG (backward compat)
// The active graph is sticky across in-app navigations (carried into the URL on
// every route) and shareable via the link.
export default function GraphUrlSync() {
  const [params, setParams] = useSearchParams()

  // URL → signal: adopt an explicit ?graph= (a deep/shared link). An ABSENT param
  // does not reset the signal, so the active graph is carried as you move between
  // /chat, /memories, /files, etc.
  createEffect(() => {
    const raw = params.graph
    if (raw === undefined || raw === null) return
    const alias = String(raw) === "" ? "main" : String(raw)
    if (alias !== selectedKgAlias()) setSelectedKgAlias(alias)
  })

  // signal → URL: reflect the active graph into the URL on every route so it's
  // carried + shareable. Main is the clean default (no param). This effect tracks
  // ONLY the signal — the current param is read with untrack() so that calling
  // setParams here does not re-trigger this same effect (which would otherwise form
  // a setParams → re-run → setParams redirect loop the router aborts with "too many
  // redirects").
  createEffect(() => {
    const alias = selectedKgAlias()
    const desired = alias === "main" ? "" : alias
    const cur = untrack(() => (params.graph ? String(params.graph) : ""))
    if (cur !== desired) {
      setParams(
        { graph: desired === "" ? undefined : desired },
        { replace: true }
      )
    }
  })

  return null
}
