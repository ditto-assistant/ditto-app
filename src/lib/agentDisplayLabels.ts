import type { ChatAgent } from "@/api/chatAgents"

/** Keep overlapping agent names distinct without changing the underlying agents. */
export function agentDisplayLabels(
  agents: readonly ChatAgent[],
  nameOf: (agent: ChatAgent) => string
): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  for (const agent of agents) names.set(agent.id, nameOf(agent))
  const groups = new Map<string, string[]>()
  for (const [id, name] of names) {
    const group = groups.get(name)
    if (group) group.push(id)
    else groups.set(name, [id])
  }
  const used = new Set(groups.keys())
  for (const [name, ids] of groups) {
    if (ids.length < 2) continue
    let length = 6
    while (new Set(ids.map((id) => id.slice(-length))).size < ids.length)
      length++
    for (const id of ids) {
      let label = `${name} · ${id.slice(-length)}`
      // A literal name can already include the generated suffix.
      while (used.has(label)) label += ` · ${id.slice(-length)}`
      used.add(label)
      names.set(id, label)
    }
  }
  return names
}
