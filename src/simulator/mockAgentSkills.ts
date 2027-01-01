import {
  AgentSkillSchema,
  AgentSkillsSchema,
  agentSkillsUrl,
  type AgentSkillsView,
} from "@/api/agentSkills"
import {
  type MockChatSidebarResult,
  simulatorChatAgentsForGraph,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"
import { simulatorSessionAgentId } from "./mockChatState"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const catalogs = new Map<string, AgentSkillsView>()

/** Saves an agent's skills as another tab would: this page isn't told. */
export function changeSimulatorSkillsElsewhere(
  agentId: string,
  change: (skills: AgentSkillsView["skills"]) => AgentSkillsView["skills"],
  kgId = ""
) {
  const path = agentSkillsUrl(agentId, kgId)
  const read = handleMockAgentSkills(path)
  if (read?.status !== 200) return read
  const view = read.body as AgentSkillsView
  return handleMockAgentSkills(path, {
    method: "PUT",
    body: { skills: change(view.skills), revision: view.revision },
  })
}

export function handleMockAgentSkills(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockChatSidebarResult | null {
  const url = new URL(path, "https://simulator.local")
  const match = url.pathname.match(
    /^\/api\/v5\/chat-agents\/([^/]+)\/skills(\/import)?$/
  )
  const threadMatch = url.pathname.match(
    /^\/api\/v5\/chat-threads\/([^/]+)\/skills$/
  )
  if (!match && !threadMatch) return null
  let requested: string
  try {
    requested = decodeURIComponent((match ?? threadMatch)![1])
  } catch {
    return { handled: true, status: 400, body: { message: "Invalid id" } }
  }
  const rawKg = url.searchParams.get("kg") ?? ""
  const kg = rawKg === "user_memories_simulator" ? "" : rawKg
  if (rawKg === "user_memories_simulator" && requested === `main:${rawKg}`)
    requested = "main"
  const thread = threadMatch
    ? simulatorSessionsForGraph(kg).find((s) => s.id === requested)
    : undefined
  const owner = thread ? simulatorSessionAgentId(thread) : requested
  if (
    threadMatch &&
    !thread &&
    requested !== "main" &&
    requested !== `main:${kg}`
  )
    return { handled: true, status: 404, body: { message: "Thread not found" } }
  const id = owner === "main" && kg ? `main:${kg}` : owner
  const agent = simulatorChatAgentsForGraph(kg).find((a) => a.id === id)
  if (!agent && id !== "main" && !id.startsWith("main:app_sim_"))
    return { handled: true, status: 404, body: { message: "Agent not found" } }
  const key = `${kg}:${id}`
  let view = catalogs.get(key)
  if (!view) {
    view = {
      // Match the real API: Personal Main's empty request alias resolves to
      // a concrete graph ID in responses.
      scope: {
        userId: SIMULATOR_USER_ID,
        agentId: id,
        kgId: kg || "sim-personal-main-kg",
      },
      skills: [],
      revision: 0,
    }
    catalogs.set(key, view)
  }
  const method = options.method ?? "GET"
  if (!match?.[2] && method === "GET")
    return { handled: true, status: 200, body: structuredClone(view) }
  const body = (options.body ?? {}) as Record<string, unknown>
  if (!match?.[2] && method === "PUT") {
    if (body.revision !== view.revision)
      return {
        handled: true,
        status: 409,
        body: { message: "Skills changed; reload before saving" },
      }
    const next = AgentSkillsSchema.safeParse({
      ...view,
      skills: body.skills,
      revision: view.revision + 1,
    })
    if (!next.success)
      return {
        handled: true,
        status: 400,
        body: { message: "Invalid catalog" },
      }
    catalogs.set(key, next.data)
    return { handled: true, status: 200, body: next.data }
  }
  if (match?.[2] && method === "POST") {
    let text = String(body.text ?? "")
      .replace(/\r\n/g, "\n")
      .trim()
    const frontmatter = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
    const fields = frontmatter?.[1] ?? ""
    if (frontmatter) text = text.slice(frontmatter[0].length).trim()
    const scalar = (value: string) => {
      try {
        return String(JSON.parse(value))
      } catch {
        return value.replace(/^["']|["']$/g, "")
      }
    }
    const name =
      (fields.match(/^name:\s*(.+)$/m)?.[1]
        ? scalar(fields.match(/^name:\s*(.+)$/m)![1])
        : undefined) ??
      text
        .match(/^#\s+(.+)$/m)?.[1]
        ?.toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") ??
      ""
    const description = scalar(
      fields.match(/^description:\s*(.+)$/m)?.[1] ?? '""'
    )
    const requiredApps =
      fields
        .match(/^requiredApps:\s*\[([^\]]*)\]/m)?.[1]
        ?.split(",")
        .map((s) => scalar(s.trim()))
        .filter(Boolean) ?? []
    const skill = AgentSkillSchema.safeParse({
      name,
      description,
      markdown: text,
      requiredApps,
      enabled: true,
    })
    if (!skill.success || !name || !text)
      return {
        handled: true,
        status: 400,
        body: { message: "Invalid Markdown skill" },
      }
    return { handled: true, status: 200, body: skill.data }
  }
  return { handled: true, status: 405, body: { message: "Method not allowed" } }
}
