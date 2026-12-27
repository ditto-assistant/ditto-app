// Only route identifiers travel in links. Keep task bodies and PR titles out of the URL.
/** Query params only the To-dos page reads; dropped when leaving it. */
export const TODO_ROUTE_PARAMS = ["space", "issue", "pull"] as const

// `activeAlias` keeps the shell on the Space it is in; the board then has to be
// named even when it is the personal one.
export function todoRoute(kgID: string, issue?: string, activeAlias = "main") {
  const query = new URLSearchParams()
  const inSpace = !!activeAlias && activeAlias !== "main"
  if (kgID && kgID !== "main") query.set("space", kgID)
  else if (inSpace) query.set("space", "main")
  if (issue) query.set("issue", issue)
  if (inSpace) query.set("graph", activeAlias)
  const search = query.toString()
  return search ? `/todos?${search}` : "/todos"
}

export function githubPullURL(ref: string) {
  const parts = /^([a-zA-Z0-9-]+)\/([a-zA-Z0-9_.-]+)\/([1-9]\d*)$/.exec(ref)
  if (!parts || parts[2] === "." || parts[2] === "..") return undefined
  return `https://github.com/${parts[1]}/${parts[2]}/pull/${parts[3]}`
}

export function todoSpaceSupported(space?: {
  isMain: boolean
  canRead: boolean
  kgID: string
}) {
  return (
    !!space && space.canRead && (space.isMain || space.kgID.startsWith("app_"))
  )
}
/** The active Space's board. `graph` keeps that Space active in the shell. */
export function activeTodoRoute(graph: {
  alias: string
  ready: boolean
  status: string
  kgID: string
}) {
  if (!graph.ready) return undefined
  if (graph.status === "main") return todoRoute("")
  return graph.kgID.startsWith("app_")
    ? `/todos?${new URLSearchParams({ graph: graph.alias })}`
    : undefined
}
