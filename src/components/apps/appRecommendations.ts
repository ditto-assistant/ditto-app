import type { ComposioApp } from "@/api/composio"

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
    return visible
      ? [{ ...latest, recommendationReason: app.recommendationReason }]
      : []
  })
}
