// Only route identifiers travel in links. Keep task bodies and PR titles out of the URL.
export function todoRoute(kgID: string, issue?: string) {
  const query = new URLSearchParams()
  if (kgID && kgID !== "main") query.set("space", kgID)
  if (issue) query.set("issue", issue)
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
export function activeTodoRoute(graph: {
  ready: boolean
  status: string
  kgID: string
}) {
  if (!graph.ready) return undefined
  if (graph.status === "main") return todoRoute("")
  return graph.kgID.startsWith("app_") ? todoRoute(graph.kgID) : undefined
}
