import type { ChatSection } from "@/api/chatSections"

/**
 * In-memory `/api/v5/chat-sections` for the simulator, mirroring the backend
 * contract: sections are per graph, a chat is in at most one section, and
 * deleting a section releases its chats.
 */
interface MockResult {
  handled: true
  status: number
  body: unknown
}

const graphs = new Map<string, ChatSection[]>()
let nextId = 1

export function resetMockChatSections(): void {
  graphs.clear()
  nextId = 1
}

const list = (kg: string): ChatSection[] => {
  let sections = graphs.get(kg)
  if (!sections) {
    sections = []
    graphs.set(kg, sections)
  }
  return sections
}

const reply = (status: number, body: unknown): MockResult => ({
  handled: true,
  status,
  body,
})

export function handleMockChatSections(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockResult | null {
  const url = new URL(path, "https://simulator.local")
  const method = options.method ?? "GET"
  const body = (options.body ?? {}) as Record<string, unknown>
  const kg = url.searchParams.get("graph") ?? ""
  const sections = list(kg)
  const release = (threadId: string) => {
    for (const section of sections)
      section.threadIds = section.threadIds.filter((id) => id !== threadId)
  }
  const releaseAgent = (agentId: string) => {
    for (const section of sections)
      section.agentIds = section.agentIds.filter((id) => id !== agentId)
  }

  const unfileAgent = url.pathname.match(
    /^\/api\/v5\/chat-section-agents\/([^/]+)$/
  )
  if (unfileAgent && method === "DELETE") {
    releaseAgent(decodeURIComponent(unfileAgent[1]))
    return reply(204, null)
  }

  const fileAgent = url.pathname.match(
    /^\/api\/v5\/chat-sections\/([^/]+)\/agents\/([^/]+)$/
  )
  if (fileAgent && method === "PUT") {
    const section = sections.find(
      (entry) => entry.id === decodeURIComponent(fileAgent[1])
    )
    if (!section) return reply(404, { error: "section not found" })
    const agentId = decodeURIComponent(fileAgent[2])
    releaseAgent(agentId)
    section.agentIds.push(agentId)
    return reply(204, null)
  }

  const unfile = url.pathname.match(
    /^\/api\/v5\/chat-section-threads\/([^/]+)$/
  )
  if (unfile && method === "DELETE") {
    release(decodeURIComponent(unfile[1]))
    return reply(204, null)
  }

  const match = url.pathname.match(
    /^\/api\/v5\/chat-sections(?:\/([^/]+)(?:\/threads\/([^/]+))?)?$/
  )
  if (!match) return null
  const sectionId = match[1] ? decodeURIComponent(match[1]) : ""
  const threadId = match[2] ? decodeURIComponent(match[2]) : ""

  if (!sectionId) {
    if (method === "GET")
      return reply(200, {
        sections: [...sections].sort((a, b) => a.position - b.position),
        supportsAgentSections: true,
      })
    if (method === "POST") {
      const name = String(body.name ?? "").trim()
      if (!name || [...name].length > 60)
        return reply(400, { error: "name must be 1-60 characters" })
      const section: ChatSection = {
        id: `sim-section-${nextId++}`,
        name,
        position: sections.length,
        threadIds: [],
        agentIds:
          typeof body.agentId === "string" && body.agentId
            ? [body.agentId]
            : [],
      }
      if (section.agentIds.length) releaseAgent(section.agentIds[0])
      sections.push(section)
      return reply(201, section)
    }
    return null
  }

  const section = sections.find((entry) => entry.id === sectionId)
  if (!section) return reply(404, { error: "section not found" })
  if (threadId && method === "PUT") {
    release(threadId)
    section.threadIds.push(threadId)
    return reply(204, null)
  }
  if (method === "PATCH") {
    if (typeof body.name === "string") {
      const name = body.name.trim()
      if (!name) return reply(400, { error: "name is required" })
      section.name = name
    }
    return reply(200, section)
  }
  if (method === "DELETE") {
    sections.splice(sections.indexOf(section), 1)
    sections.forEach((entry, index) => (entry.position = index))
    return reply(204, null)
  }
  return null
}
