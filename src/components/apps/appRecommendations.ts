import type { ComposioApp } from "@/api/composio"
import { untrack } from "solid-js"
import { createMutable, modifyMutable, reconcile } from "solid-js/store"

type Views = Map<string, Map<ComposioApp["recommendationReason"], ComposioApp>>
export type AppRecommendationInputs = [
  recommendations: ComposioApp[],
  current: ComposioApp[],
  native: {
    slug: string
    connected: boolean
    connecting?: boolean
    recommendationSlugs?: string[]
  }[],
  query: string,
  category: string,
]

/** One directory owns this cache. Owner changes and sign-out discard it before
 * any view can be returned; removed suggestions also release their entries. */
export function createAppRecommendationFilter() {
  const views: Views = new Map()
  let owner: string | undefined
  return (uid: string | undefined, ...args: AppRecommendationInputs) => {
    if (uid !== owner) {
      views.clear()
      owner = uid
    }
    if (!uid) return []
    const slugs = new Set(args[0].map((app) => app.slug))
    for (const slug of views.keys()) if (!slugs.has(slug)) views.delete(slug)
    return filterRecommendations(views, ...args)
  }
}

function recommendationView(
  views: Views,
  latest: ComposioApp,
  reason: ComposioApp["recommendationReason"]
) {
  let byReason = views.get(latest.slug)
  if (!byReason) {
    byReason = new Map()
    views.set(latest.slug, byReason)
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
function filterRecommendations(
  views: Views,
  ...[
    recommendations,
    current,
    native,
    query,
    category,
  ]: AppRecommendationInputs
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
    return visible
      ? [recommendationView(views, latest, app.recommendationReason)]
      : []
  })
}
