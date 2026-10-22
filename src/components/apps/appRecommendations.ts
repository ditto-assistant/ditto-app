import type { ComposioApp } from "@/api/composio"
import { untrack } from "solid-js"
import { createMutable, modifyMutable, reconcile } from "solid-js/store"

// Weak keys follow the account-scoped catalog objects' lifetime. Keep a stable
// view per reason, while refreshing its fields when that live object changes.
const views = new WeakMap<
  ComposioApp,
  Map<ComposioApp["recommendationReason"], ComposioApp>
>()
function recommendationView(
  latest: ComposioApp,
  reason: ComposioApp["recommendationReason"]
) {
  let byReason = views.get(latest)
  if (!byReason) {
    byReason = new Map()
    views.set(latest, byReason)
  }
  const data = { ...latest, recommendationReason: reason }
  const existing = byReason.get(reason)
  if (existing) {
    untrack(() => modifyMutable(existing, reconcile(data)))
    return existing
  }
  const view = createMutable(data)
  byReason.set(reason, view)
  return view
}

/** Recheck live catalog/native state so a cached suggestion disappears as soon
 * as a connection changes. Provider authorization remains an explicit action. */
export function visibleAppRecommendations(
  recommendations: ComposioApp[],
  current: ComposioApp[],
  native: {
    slug: string
    connected: boolean
    connecting?: boolean
    recommendationSlugs?: string[]
  }[],
  query: string,
  category: string
): ComposioApp[] {
  const live = new Map(current.map((app) => [app.slug, app]))
  const excluded = new Set(
    native
      .filter((app) => app.connected || app.connecting)
      .flatMap((app) => app.recommendationSlugs ?? [app.slug])
  )
  const seen = new Set<string>()
  return recommendations.flatMap((app) => {
    if (seen.has(app.slug)) return []
    seen.add(app.slug)
    const latest = live.get(app.slug) ?? app
    const visible =
      !excluded.has(app.slug) &&
      latest.connectionStatus === "available" &&
      !latest.noAuth &&
      latest.toolCount > 0 &&
      latest.authSchemes.length > 0 &&
      !latest.connections.some((account) =>
        ["ACTIVE", "INITIATED", "INITIALIZING"].includes(account.status)
      ) &&
      (!query.trim() ||
        `${latest.name} ${latest.description}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase())) &&
      (!category ||
        latest.categories.some(
          (value) => value.toLocaleLowerCase() === category.toLocaleLowerCase()
        ))
    return visible ? [recommendationView(latest, app.recommendationReason)] : []
  })
}
