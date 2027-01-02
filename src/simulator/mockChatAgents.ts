import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  persistSimulatorSessionTitle,
  restoreSimulatorSessionTitles,
} from "./simulatorSessionTitles"
import {
  persistSimulatorSessionMetadata,
  restoreSimulatorSessionMetadata,
} from "./simulatorSessionMetadata"
import { restoreSimulatorSessionMemorySaving } from "./simulatorSessionMemorySaving"
import {
  mergeSimulatorAvatar,
  persistSimulatorAgentCustomization,
  restoreSimulatorAgentCustomizations,
} from "./simulatorAgentCustomizations"
import {
  PIXEL_COLORS,
  PIXEL_SHAPES,
  type PixelAvatarCustomization,
  storedPixelLook,
} from "@/components/shell/pixelAvatarCustomization"
import {
  createSimulatorSession,
  deleteSimulatorSession,
  type SimulatorChatAgentRow,
  simulatorChatAgentRows,
  simulatorConversationsBySession,
  simulatorSessionAgentId,
  simulatorSessions,
} from "./mockChatState"
import {
  mergeCachedConversation,
  splitCachedConversation,
} from "@/lib/conversationMove"
import {
  type MockChatSidebarResult,
  simulatorChatAgentsForGraph,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"
import {
  SHARED_AGENT_PEER_PATH,
  sharedAgentScenario,
  simulatorPeerAgent,
  simulatorSharedAgents,
} from "./mockSharedAgent"
import { isLiveSimulatorPersonalSpaceKG } from "./routes/workspaceState"

const STORAGE_KEY = "ditto-simulator-created-agents-and-chats"
const createdAgents = new Set<string>()
const createdThreads = new Set<string>()
let hydrated = false
let titlesHydrated = false

// Registered dedicated graphs owned by this simulator user. Never synthesize a
// Main for an arbitrary namespace or shared/read-only graph.
export const simulatorPersonalSpaceKGs = ["app_sim_research", "app_sim_writing"]
const isCanonicalSpaceMain = (id: string, kg: string | undefined) =>
  !!kg &&
  (simulatorPersonalSpaceKGs.includes(kg) ||
    isLiveSimulatorPersonalSpaceKG(kg)) &&
  id === `main:${kg}`

// Persist only records created by the user; shipped fixtures remain deterministic.
// This makes a real reload a useful creation check, rather than losing every
// new agent/chat simply because the in-page simulator was reinitialized.
function hydrateCreatedChats() {
  if (hydrated) return
  hydrated = true
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return
    const saved = JSON.parse(raw) as {
      agents: SimulatorChatAgentRow[]
      sessions: Session[]
    }
    for (const row of saved.agents ?? []) {
      if (
        !row.id.startsWith("sim-created-agent-") &&
        !(isCanonicalSpaceMain(row.id, row.kgId) && row.mainThreadId === row.id)
      )
        continue
      if (!simulatorChatAgentRows.some((existing) => existing.id === row.id))
        simulatorChatAgentRows.push(row)
      createdAgents.add(row.id)
    }
    for (const session of saved.sessions ?? []) {
      if (
        !session.id.startsWith("sim-thread-") &&
        !(
          isCanonicalSpaceMain(session.id, session.kgID) &&
          session.agentId === session.id &&
          session.threadKind === "main"
        )
      )
        continue
      if (!simulatorSessions.some((existing) => existing.id === session.id)) {
        simulatorSessions.unshift(session)
        simulatorConversationsBySession.set(session.id, [])
      }
      createdThreads.add(session.id)
    }
  } catch {
    // Private-mode storage or an obsolete local fixture must not break boot.
  }
}

function persistCreatedChats() {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({
        agents: simulatorChatAgentRows.filter((row) =>
          createdAgents.has(row.id)
        ),
        sessions: simulatorSessions.filter((row) => createdThreads.has(row.id)),
      })
    )
  } catch {
    // The current tab remains usable when persistent storage is unavailable.
  }
}

/** Resolve the same exact-KG Main alias used by canonical v3 metadata writes. */
export function resolveSimulatorMainSession(
  id: string,
  kg: string,
  materialize = false
): Session | undefined {
  const scope = kg === "user_memories_simulator" ? "" : kg
  if (id.startsWith("main:") && (!scope || id !== `main:${scope}`)) return
  const sessions = simulatorSessionsForGraph(scope)
  const legacy = sessions.find((session) => session.id === "main")
  if (legacy && (id === "main" || id === `main:${scope}`))
    return id === "main" ? legacy : undefined
  const actualId = scope && id === "main" ? `main:${scope}` : id
  const existing = sessions.find((session) => session.id === actualId)
  if (existing) return existing
  if (!isCanonicalSpaceMain(actualId, scope)) return
  const session: Session = {
    id: actualId,
    agentId: actualId,
    kgID: scope,
    type: "chat",
    threadKind: "main",
    title: "Main Ditto",
    status: "active",
    pinned: false,
    metadata: {},
    createdAt: "0001-01-01T00:00:00Z",
    updatedAt: "0001-01-01T00:00:00Z",
  }
  if (materialize) {
    session.createdAt = session.updatedAt = new Date().toISOString()
    simulatorSessions.unshift(session)
    simulatorConversationsBySession.set(actualId, [])
    simulatorChatAgentRows.push({
      id: actualId,
      mainThreadId: actualId,
      kgId: scope,
      kind: "main",
      name: "Main Ditto",
      pinned: false,
    })
    createdAgents.add(actualId)
    createdThreads.add(actualId)
    persistCreatedChats()
  }
  return session
}

function createThread(
  agent: Pick<ChatAgent, "id" | "kgId">,
  title: string,
  main = false
) {
  const session = createSimulatorSession({
    title,
    agentId: agent.id,
    threadKind: main ? "main" : "normal",
    metadata: agent.kgId ? { kgId: agent.kgId } : undefined,
  })
  createdThreads.add(session.id)
  persistCreatedChats()
  return session
}

/**
 * The writer defaults the simulator's own fixtures and thread-create path use.
 * Mirrors `isPlaceholderThreadTitle` so the mock refuses to rename a chat the
 * user already named, exactly as the backend does.
 */
function isPlaceholderSimulatorTitle(title: string): boolean {
  const lower = title.trim().toLowerCase()
  if (lower === "") return true
  return (
    lower === "new thread" ||
    lower === "new chat" ||
    lower === "untitled" ||
    lower === "untitled agent" ||
    lower === "untitled thread"
  )
}

/**
 * A deterministic stand-in for the model's title: the first six words of the
 * prompt, sentence-cased. Deterministic on purpose — a harness asserting the
 * row's text after sending a known prompt needs a known answer.
 */
function simulatorTitleFromPrompt(prompt: string): string {
  const words = prompt.split(/\s+/).filter(Boolean).slice(0, 6)
  const text = words.join(" ").replace(/[.!:;,]+$/, "")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function hydrateSimulatorChatEdits() {
  hydrateCreatedChats()
  if (!titlesHydrated) {
    titlesHydrated = true
    const restoredTitles = restoreSimulatorSessionTitles(simulatorSessions)
    for (const row of simulatorChatAgentRows) {
      if (!restoredTitles.includes(row.mainThreadId)) continue
      const title = simulatorSessions.find(
        (session) => session.id === row.mainThreadId
      )?.title
      if (title?.trim()) row.name = title
    }
    restoreSimulatorSessionMetadata(simulatorSessions)
    restoreSimulatorSessionMemorySaving(simulatorSessions)
    restoreSimulatorAgentCustomizations(simulatorChatAgentRows)
  }
}

function parseSimulatorPixelAvatar(
  raw: unknown
): { ok: PixelAvatarCustomization | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { ok: undefined }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "invalid avatar" }
  }
  const record = raw as Record<string, unknown>
  const color =
    typeof record.color === "string" ? record.color.trim().toLowerCase() : ""
  const shape =
    typeof record.shape === "string" ? record.shape.trim().toLowerCase() : ""
  const outfit = storedPixelLook(record)?.outfit
  if (!color && !shape && !outfit)
    return { error: "avatar must specify color, shape or outfit" }
  if (color && !(PIXEL_COLORS as readonly string[]).includes(color)) {
    return { error: `unsupported avatar color "${color}"` }
  }
  if (shape && !(PIXEL_SHAPES as readonly string[]).includes(shape)) {
    return { error: `unsupported avatar shape "${shape}"` }
  }
  return {
    ok: {
      ...(color ? { color: color as PixelAvatarCustomization["color"] } : {}),
      ...(shape ? { shape: shape as PixelAvatarCustomization["shape"] } : {}),
      ...(outfit ? { outfit } : {}),
    },
  }
}

type MockAgentSharesBucket = {
  shares: Array<{
    id: string
    userUid: string
    username: string
    displayName: string
    role: string
    createdAt: string
  }>
  invites: Array<{
    id: string
    email: string
    role: string
    status: string
    createdAt: string
  }>
}

const mockAgentSharesByAgent = new Map<string, MockAgentSharesBucket>()

function getMockAgentSharesBucket(agentId: string): MockAgentSharesBucket {
  let bucket = mockAgentSharesByAgent.get(agentId)
  if (!bucket) {
    bucket = { shares: [], invites: [] }
    mockAgentSharesByAgent.set(agentId, bucket)
  }
  return bucket
}

export function handleMockChatAgents(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockChatSidebarResult | null {
  hydrateSimulatorChatEdits()
  const url = new URL(path, "https://simulator.local")
  const method = options.method ?? "GET"
  if (
    url.pathname === "/api/v5/chat-agents/shared-with-me" &&
    method === "GET"
  ) {
    return {
      handled: true,
      status: 200,
      body: { agents: simulatorSharedAgents() },
    }
  }
  if (
    url.pathname === SHARED_AGENT_PEER_PATH &&
    method === "GET" &&
    sharedAgentScenario()
  ) {
    return {
      handled: true,
      status: 200,
      body: { agent: simulatorPeerAgent() },
    }
  }
  const shareMatch = url.pathname.match(
    /^\/api\/v5\/chat-agents\/([^/]+)\/shares(?:\/([^/]+))?$/
  )
  if (shareMatch) {
    const agentId = decodeURIComponent(shareMatch[1] ?? "")
    const shareId = shareMatch[2] ? decodeURIComponent(shareMatch[2]) : ""
    const bucket = getMockAgentSharesBucket(agentId)
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: { shares: [...bucket.shares], invites: [...bucket.invites] },
      }
    }
    if (method === "POST") {
      const reqBody = (options.body ?? {}) as Record<string, unknown>
      const target = String(
        reqBody.target ?? reqBody.email ?? reqBody.username ?? ""
      ).trim()
      if (!target) {
        return {
          handled: true,
          status: 400,
          body: { error: "target is required" },
        }
      }
      const nowIso = new Date().toISOString()
      if (target.includes("@") && !target.startsWith("@")) {
        const invite = {
          id: `sim-invite-${crypto.randomUUID()}`,
          email: target.toLowerCase(),
          role: "editor",
          status: "pending",
          createdAt: nowIso,
        }
        bucket.invites.push(invite)
        return { handled: true, status: 201, body: { invite } }
      }
      const handle = target.replace(/^@/, "")
      const share = {
        id: `sim-share-${crypto.randomUUID()}`,
        userUid: `sim-user-${handle}`,
        username: handle,
        displayName: `@${handle}`,
        role: "editor",
        createdAt: nowIso,
      }
      bucket.shares.push(share)
      return { handled: true, status: 201, body: { share } }
    }
    if (method === "DELETE") {
      bucket.shares = bucket.shares.filter((s) => s.id !== shareId)
      bucket.invites = bucket.invites.filter((i) => i.id !== shareId)
      return { handled: true, status: 200, body: { revoked: true } }
    }
  }
  if (
    /^\/api\/v5\/chat-agents\/[^/]+\/participants$/.test(url.pathname) &&
    method === "GET"
  ) {
    return { handled: true, status: 200, body: { participants: [] } }
  }
  const match = url.pathname.match(
    /^\/api\/v5\/chat-agents(?:\/([^/]+)(?:\/(threads|connections|sessions|placement|merge)(?:\/([^/]+)\/(title|move|move-back))?)?)?$/
  )
  if (!match) return null
  const body = (options.body ?? {}) as Record<string, unknown>
  const kg = url.searchParams.get("kg") ?? String(body.kg ?? "")
  let id = match[1] ? decodeURIComponent(match[1]) : ""
  const sub = match[2]
  const threadIdInPath = match[3] ? decodeURIComponent(match[3]) : ""
  const threadAction = match[4] ?? ""
  if (!id) {
    if (method === "GET" && url.searchParams.get("status") === "deleted") {
      return {
        handled: true,
        status: 200,
        body: {
          agents: kg
            ? []
            : [
                {
                  id: "sim-deleted-agent",
                  kind: "chat",
                  name: "Offsite planner",
                  status: "deleted",
                },
              ],
        },
      }
    }
    if (method === "GET") {
      const dittoOnlyParam = (
        url.searchParams.get("ditto_agents_only") ?? ""
      ).trim()
      const dittoOnly =
        dittoOnlyParam.toLowerCase() === "true" || dittoOnlyParam === "1"
      const allAgents = simulatorChatAgentsForGraph(kg)
      const agents = dittoOnly
        ? allAgents.filter(
            (agent) =>
              (agent.kind === "main" || agent.kind === "chat") &&
              !/^external:inference-[0-9a-f]{12}$/.test(agent.id) &&
              agent.id !== "ditto-instruction-sync" &&
              agent.metadata?.mcpAutoCreated !== true
          )
        : allAgents
      return {
        handled: true,
        status: 200,
        body: { agents },
      }
    }
    if (method === "POST") {
      const name = String(body.name ?? "").trim()
      if (!name)
        return {
          handled: true,
          status: 400,
          body: { error: "name is required" },
        }
      const parsedAvatar = parseSimulatorPixelAvatar(body.avatar)
      if ("error" in parsedAvatar) {
        return {
          handled: true,
          status: 400,
          body: { error: parsedAvatar.error },
        }
      }
      const agent: SimulatorChatAgentRow = {
        id: `sim-created-agent-${crypto.randomUUID()}`,
        kind: "chat",
        name,
        mainThreadId: "",
        kgId: kg,
        pinned: false,
        ...(parsedAvatar.ok ? { metadata: { avatar: parsedAvatar.ok } } : {}),
      }
      simulatorChatAgentRows.push(agent)
      createdAgents.add(agent.id)
      agent.mainThreadId = createThread(
        { id: agent.id, kgId: kg },
        "Main chat",
        true
      ).id
      persistCreatedChats()
      return {
        handled: true,
        status: 201,
        body: simulatorChatAgentsForGraph(kg).find(
          (row) => row.id === agent.id
        ),
      }
    }
    return {
      handled: true,
      status: 405,
      body: { error: "method not allowed" },
    }
  }

  if (sub === "placement") {
    // POST /placement — where a message typed on Home belongs. The backend
    // asks a decision model; the simulator answers deterministically so a
    // scenario can steer it: a message that names one of the agent's chats by
    // its title is placed there, and anything else belongs in Main.
    if (method !== "POST") return { handled: true, status: 405, body: {} }
    const message = String(body.message ?? "")
      .trim()
      .toLowerCase()
    const main = resolveSimulatorMainSession(id, kg, false)
    const agentID = main?.id ?? id
    // Like every other route under an agent, an agent that does not exist is
    // a 404, not an answer.
    if (
      !main &&
      !simulatorChatAgentsForGraph(kg).some((row) => row.id === agentID)
    )
      return { handled: true, status: 404, body: { error: "agent not found" } }
    const match = message
      ? simulatorSessions
          .filter(
            (session) =>
              // The fixtures' plain chats name no agent; like the app, treat
              // them as Main's.
              (simulatorSessionAgentId(session) || "main") === agentID &&
              session.id !== agentID &&
              session.type !== "external" &&
              (session.threadKind ?? "normal") === "normal" &&
              session.status === "active" &&
              !isPlaceholderSimulatorTitle(session.title) &&
              message.includes(session.title.trim().toLowerCase())
          )
          // "Work planning" names that chat, not the one titled "Work".
          .toSorted((a, b) => b.title.trim().length - a.title.trim().length)[0]
      : undefined
    return {
      handled: true,
      status: 200,
      body: match
        ? {
            placed: true,
            threadID: match.id,
            title: match.title,
            reason: "matched",
            confidence: 0.95,
          }
        : {
            placed: false,
            threadID: "",
            title: "",
            reason: message ? "no_match" : "empty_message",
            confidence: 0,
          },
    }
  }

  let parsedAvatar:
    | { ok: PixelAvatarCustomization | undefined }
    | { error: string }
    | undefined
  if (!sub && method === "PATCH") {
    parsedAvatar = parseSimulatorPixelAvatar(body.avatar)
    if ("error" in parsedAvatar) {
      const exists =
        simulatorChatAgentsForGraph(kg).some(
          (candidate) => candidate.id === id
        ) ||
        ((id === "main" || id.startsWith("main:")) &&
          Boolean(resolveSimulatorMainSession(id, kg, false)))
      if (!exists)
        return {
          handled: true,
          status: 404,
          body: { error: "agent not found" },
        }
      return {
        handled: true,
        status: 400,
        body: { error: parsedAvatar.error },
      }
    }
    if (typeof body.name === "string" && !body.name.trim()) {
      const exists =
        simulatorChatAgentsForGraph(kg).some(
          (candidate) => candidate.id === id
        ) ||
        ((id === "main" || id.startsWith("main:")) &&
          Boolean(resolveSimulatorMainSession(id, kg, false)))
      if (!exists)
        return {
          handled: true,
          status: 404,
          body: { error: "agent not found" },
        }
      return {
        handled: true,
        status: 400,
        body: { error: "name cannot be empty" },
      }
    }
  }
  if (
    ((sub === "threads" && method === "POST") ||
      (!sub && method === "PATCH")) &&
    (id === "main" || id.startsWith("main:"))
  ) {
    const main = resolveSimulatorMainSession(id, kg, true)
    if (!main)
      return { handled: true, status: 404, body: { error: "agent not found" } }
    id = main.id
  }
  const agent = simulatorChatAgentsForGraph(kg).find((row) => row.id === id)
  if (!agent)
    return { handled: true, status: 404, body: { error: "agent not found" } }
  if (!sub && method === "GET")
    return { handled: true, status: 200, body: agent }
  if (!sub && method === "PATCH") {
    const validAvatar =
      parsedAvatar && "ok" in parsedAvatar ? parsedAvatar.ok : undefined
    let row = simulatorChatAgentRows.find((candidate) => candidate.id === id)
    if (!row) {
      row = {
        id: agent.id,
        kind:
          agent.id === "main" || agent.id.startsWith("main:")
            ? "main"
            : agent.kind,
        name: agent.name,
        mainThreadId: agent.mainThreadId,
        kgId: agent.kgId,
        pinned: agent.pinned,
        metadata: { ...agent.metadata },
      }
      simulatorChatAgentRows.push(row)
    }
    const mainSession = simulatorSessionsForGraph(kg).find(
      (session) => session.id === row!.mainThreadId || session.id === row!.id
    )
    const nextName =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim()
        : undefined
    if (nextName) {
      row.name = nextName
      if (mainSession) {
        mainSession.title = nextName
        persistSimulatorSessionTitle(mainSession.id, nextName)
      }
    }
    const nextPinned =
      typeof body.pinned === "boolean" ? body.pinned : undefined
    if (nextPinned !== undefined) row.pinned = nextPinned
    if (body.status === "active" || body.status === "archived")
      row.status = body.status
    let mergedAvatar: PixelAvatarCustomization | undefined
    if (validAvatar) {
      mergedAvatar = mergeSimulatorAvatar(row.metadata?.avatar, validAvatar)
      row.metadata = { ...(row.metadata ?? {}), avatar: mergedAvatar }
      if (mainSession) {
        mainSession.metadata = {
          ...(mainSession.metadata ?? {}),
          avatar: mergedAvatar,
        }
        persistSimulatorSessionMetadata(mainSession)
      }
    }
    if (nextName || mergedAvatar || nextPinned !== undefined) {
      persistSimulatorAgentCustomization(row.id, {
        ...(nextName ? { name: nextName } : {}),
        ...(mergedAvatar ? { avatar: mergedAvatar } : {}),
        ...(nextPinned !== undefined ? { pinned: nextPinned } : {}),
      })
    }
    persistCreatedChats()
    return {
      handled: true,
      status: 200,
      body: simulatorChatAgentsForGraph(kg).find(
        (candidate) => candidate.id === id
      ),
    }
  }
  if (sub === "merge") {
    // POST /merge — the sources' threads join this agent and the sources are
    // gone. A source's main chat becomes an ordinary one, as on the backend.
    if (method !== "POST") return { handled: true, status: 405, body: {} }
    const requested = Array.isArray(body.sourceAgentIds)
      ? body.sourceAgentIds.map(String)
      : []
    const sources = requested.map((sourceId) =>
      simulatorChatAgentsForGraph(kg).find((row) => row.id === sourceId)
    )
    if (sources.length === 0 || requested.includes(agent.id))
      return { handled: true, status: 400, body: { error: "invalid sources" } }
    if (sources.some((source) => !source || source.kind === "main"))
      return { handled: true, status: 404, body: { error: "agent not found" } }
    let threads = 0
    for (const session of simulatorSessions) {
      const owner = simulatorSessionAgentId(session)
      if (!owner || !requested.includes(owner)) continue
      session.agentId = agent.id
      if (session.threadKind === "main") session.threadKind = "normal"
      threads++
    }
    for (const sourceId of requested) {
      const index = simulatorChatAgentRows.findIndex(
        (row) => row.id === sourceId
      )
      if (index >= 0) simulatorChatAgentRows.splice(index, 1)
      createdAgents.delete(sourceId)
    }
    persistCreatedChats()
    return {
      handled: true,
      status: 200,
      body: { agent, moved: { threads, agents: requested.length } },
    }
  }
  if (sub === "connections" && method === "GET")
    return {
      handled: true,
      status: 200,
      body: { connections: agent.connections },
    }
  if (sub === "sessions" && method === "GET")
    return { handled: true, status: 200, body: { sessions: [] } }
  // A thread this agent may move from or into: the backend refuses another
  // agent's thread, or a retired one, as if it did not exist. The fixtures'
  // plain chats name no agent; like placement, treat them as Main's.
  const threadBelongsToAgent = (threadId: string) =>
    simulatorSessions.some(
      (row) =>
        row.id === threadId &&
        row.status === "active" &&
        (simulatorSessionAgentId(row) || "main") === agent.id
    )
  const chatAgentNotFound = {
    handled: true,
    status: 404,
    body: { code: "not_found", message: "chat agent not found" },
  } as const
  if (sub === "threads" && threadAction === "move") {
    // POST /threads/{thread_id}/move — a conversation leaves the chat it was
    // placed in for a new one under the same agent. The split is the one the
    // app applies to its own cache, so the mock and the client cannot disagree
    // about which pairs a conversation holds.
    if (method !== "POST") return { handled: true, status: 405, body: {} }
    const sourceId =
      threadIdInPath === "main" ? agent.mainThreadId : threadIdInPath
    if (sourceId !== agent.mainThreadId && !threadBelongsToAgent(sourceId))
      return chatAgentNotFound
    const split = splitCachedConversation(
      {
        pages: [
          {
            items: simulatorConversationsBySession.get(sourceId) ?? [],
            nextCursor: "",
          },
        ],
        pageParams: [""],
      },
      String(body.fromPairID ?? "")
    )
    if (!split)
      return {
        handled: true,
        status: 404,
        body: {
          code: "move_not_found",
          message: "that message is no longer in this chat",
        },
      }
    if (split.remaining.pages[0]!.items.length === 0)
      return {
        handled: true,
        status: 409,
        body: {
          code: "move_nothing_before",
          message: "this conversation is already at the start of its chat",
        },
      }
    const thread = createThread({ id: agent.id, kgId: kg }, "New Thread")
    // The new chat remembers where it came from; that is what "Move back"
    // reads. Recorded before the thread is persisted for the next reload.
    thread.metadata = { ...thread.metadata, movedFrom: { threadID: sourceId } }
    persistCreatedChats()
    simulatorConversationsBySession.set(
      sourceId,
      split.remaining.pages[0]!.items
    )
    simulatorConversationsBySession.set(thread.id, split.moved.toReversed())
    return {
      handled: true,
      status: 201,
      body: { thread, movedPairs: split.moved.length },
    }
  }
  if (sub === "threads" && threadAction === "move-back") {
    // POST /threads/{thread_id}/move-back — undo a move: everything in the
    // chat returns to the chat it came from, and the emptied chat is retired.
    if (method !== "POST") return { handled: true, status: 405, body: {} }
    const moved = simulatorSessions.find((row) => row.id === threadIdInPath)
    if (!moved || !threadBelongsToAgent(moved.id)) return chatAgentNotFound
    const originId = moved.metadata?.movedFrom?.threadID
    if (!originId)
      return {
        handled: true,
        status: 409,
        body: {
          code: "move_no_origin",
          message: "this chat was not moved from another one",
        },
      }
    // Only this agent's own chat can take the conversation back; any other
    // origin reads as gone, as it does on the backend.
    const originExists =
      originId === agent.mainThreadId || threadBelongsToAgent(originId)
    if (!originExists)
      return {
        handled: true,
        status: 409,
        body: {
          code: "move_origin_gone",
          message: "the chat this came from is no longer there",
        },
      }
    const returning = simulatorConversationsBySession.get(moved.id) ?? []
    const merged = mergeCachedConversation(
      {
        pages: [
          {
            items: simulatorConversationsBySession.get(originId) ?? [],
            nextCursor: "",
          },
        ],
        pageParams: [""],
      },
      returning
    )
    simulatorConversationsBySession.set(
      originId,
      merged?.pages[0]?.items ?? [
        ...returning,
        ...(simulatorConversationsBySession.get(originId) ?? []),
      ]
    )
    deleteSimulatorSession(moved.id)
    createdThreads.delete(moved.id)
    persistCreatedChats()
    return {
      handled: true,
      status: 200,
      body: { originThreadID: originId, movedPairs: returning.length },
    }
  }
  if (sub === "threads") {
    // POST /threads/{thread_id}/title — the interactive titler. Answers with
    // the same shape the backend does so the sidebar shimmer, the optimistic
    // patch and the skip path can all be driven in the simulator.
    if (threadIdInPath) {
      if (method !== "POST") return { handled: true, status: 405, body: {} }
      const prompt = String(body.prompt ?? "").trim()
      if (!prompt)
        return {
          handled: true,
          status: 400,
          body: { error: "prompt is required" },
        }
      const session = simulatorSessions.find(
        (candidate) => candidate.id === threadIdInPath
      )
      if (!session) return { handled: true, status: 404, body: {} }
      // Mirror the backend guard: only a placeholder title is replaced.
      if (!isPlaceholderSimulatorTitle(session.title))
        return {
          handled: true,
          status: 200,
          body: { title: "", status: "skipped", reason: "already titled" },
        }
      const title = simulatorTitleFromPrompt(prompt)
      session.title = title
      persistSimulatorSessionTitle(session.id, title)
      return {
        handled: true,
        status: 200,
        body: { title, status: "renamed" },
      }
    }
    if (method === "POST")
      return {
        handled: true,
        status: 201,
        body: createThread(agent, String(body.title ?? "New chat")),
      }
    if (method === "GET") {
      const statusParam = url.searchParams.get("status") ?? "active"
      const threadKindParam = url.searchParams.get("thread_kind") ?? ""
      const sessions = simulatorSessionsForGraph(kg).filter(
        (session) =>
          (statusParam === "all"
            ? session.status !== "deleted"
            : session.status === statusParam) &&
          (!threadKindParam ||
            (session.threadKind ?? "normal") === threadKindParam) &&
          simulatorSessionAgentId(session) === id
      )
      const maxLimit = threadKindParam === "normal" ? 500 : 100
      const limit = Math.min(
        maxLimit,
        Math.max(1, Number(url.searchParams.get("limit")) || 50)
      )
      const start = Math.max(0, Number(url.searchParams.get("cursor")) || 0)
      const items = sessions.slice(start, start + limit)
      return {
        handled: true,
        status: 200,
        body: {
          items,
          nextCursor:
            start + items.length < sessions.length
              ? String(start + items.length)
              : "",
        },
      }
    }
  }
  return { handled: true, status: 405, body: { error: "method not allowed" } }
}
