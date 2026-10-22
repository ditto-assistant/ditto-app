import type { ComposioApp } from "@/api/composio"

/** Recheck live catalog/native state so a cached suggestion disappears as soon
 * as a connection changes. Provider authorization remains an explicit action. */
export function visibleAppRecommendations(
  recommendations: ComposioApp[],
  current: ComposioApp[],
  native: { slug: string; connected: boolean; connecting?: boolean }[],
  query: string,
  category: string
): ComposioApp[] {
  const live = new Map(current.map((app) => [app.slug, app]))
  const excluded = new Set(
    native
      .filter((app) => app.connected || app.connecting)
      .map((app) => app.slug)
  )
  const seen = new Set<string>()
  return recommendations.filter((app) => {
    if (seen.has(app.slug)) return false
    seen.add(app.slug)
    const latest = live.get(app.slug) ?? app
    return (
      !excluded.has(app.slug) &&
      latest.connectionStatus === "available" &&
      !latest.noAuth &&
      latest.toolCount > 0 &&
      latest.authSchemes.length > 0 &&
      !latest.connections.some((account) =>
        ["ACTIVE", "INITIATED", "INITIALIZING"].includes(account.status)
      ) &&
      (!query.trim() ||
        `${app.name} ${app.description}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase())) &&
      (!category ||
        app.categories.some(
          (value) => value.toLocaleLowerCase() === category.toLocaleLowerCase()
        ))
    )
  })
}
