import type {
  GroupMeAlbumDetail,
  GroupMeEvent,
  GroupMePoll,
} from "@/api/groupme"
import {
  appendSimulatorConnectorMessage,
  listSimulatorConnectorMessages,
} from "./mockChatState"

type Response =
  | { handled: true; status: number; body?: unknown }
  | { handled: false }
type State = {
  polls: GroupMePoll[]
  events: GroupMeEvent[]
  albums: GroupMeAlbumDetail[]
  pins: Set<string>
  receipts: Map<string, { fingerprint: string; body: unknown }>
  next: number
}
const states = new Map<string, State>()
export const resetMockGroupMeFeatures = () => states.clear()
const allowedSessions = new Set([
  "external:groupme-synthetic-1",
  "external:groupme-qa-old",
])
const page = (items: unknown[]) => ({
  items: items.slice(0, 20),
  nextCursor: "",
})
const ok = (body: unknown): Response => ({ handled: true, status: 200, body })
const problem = (status: number, detail: string): Response => ({
  handled: true,
  status,
  body: {
    type: "about:blank",
    title: "Synthetic GroupMe action failed",
    status,
    detail,
    ref: "sim-groupme-feature",
  },
})
const fixture = (session: string): State => {
  let state = states.get(session)
  if (!state) {
    state = {
      polls: [
        {
          id: "101",
          title: "Synthetic lunch poll",
          options: [
            { id: "1", title: "Pizza", voteCount: 0, votedByMe: false },
            { id: "2", title: "Salad", voteCount: 0, votedByMe: false },
          ],
          multipleChoice: false,
          public: true,
          closed: false,
          totalVotes: 0,
          canManage: true,
          expiresAt: "",
        },
      ],
      events: [
        {
          id: "201",
          title: "Synthetic planning event",
          description: "Offline feature walkthrough",
          startsAt: "2026-12-01T16:00:00.000Z",
          endsAt: "2026-12-01T17:00:00.000Z",
          location: "Synthetic room",
          timeZone: "UTC",
          isAllDay: false,
          videoCall: false,
          reminders: [],
          goingCount: 0,
          rsvp: null,
        },
      ],
      albums: [
        {
          album: { id: "301", title: "Synthetic photos", mediaCount: 0 },
          items: [],
          nextCursor: "",
        },
      ],
      pins: new Set(),
      receipts: new Map(),
      next: 1000,
    }
    states.set(session, state)
  }
  return state
}

/** Opt-in synthetic state only. Unknown rich operations never fall through to a provider. */
export function handleMockGroupMeFeatures(
  path: string,
  options: { method?: string; body?: unknown }
): Response {
  if (
    typeof window === "undefined" ||
    !new URLSearchParams(window.location.search).has("groupmeQA")
  )
    return { handled: false }
  const url = new URL(path, "https://simulator.invalid")
  const matched = url.pathname.match(
    /^\/api\/v5\/users\/[^/]+\/connector-threads\/([^/]+)\/groupme\/(.+)$/
  )
  if (!matched) return { handled: false }
  const session = decodeURIComponent(matched[1]),
    route = matched[2],
    method = options.method ?? "GET"
  if (!allowedSessions.has(session))
    return problem(404, "Synthetic conversation not found")
  const state = fixture(session)
  if (url.searchParams.get("cursor"))
    return problem(422, "Synthetic fixture has one bounded page")
  const messages = () =>
    listSimulatorConnectorMessages(
      session,
      new URLSearchParams({ limit: "100" })
    ).messages
  if (method === "GET") {
    if (route === "pins")
      return ok(page(messages().filter((row) => state.pins.has(row.messageId))))
    if (route === "polls") return ok(page(state.polls))
    if (route === "events") return ok(page(state.events))
    if (route === "albums")
      return ok(page(state.albums.map((row) => row.album)))
    const [kind, id, extra] = route.split("/")
    if (extra) return problem(404, "Unknown synthetic GroupMe operation")
    const found =
      kind === "polls"
        ? state.polls.find((row) => row.id === id)
        : kind === "events"
          ? state.events.find((row) => row.id === id)
          : kind === "albums"
            ? state.albums.find((row) => row.album.id === id)
            : undefined
    return found ? ok(found) : problem(404, "Synthetic resource not found")
  }
  const form =
    typeof FormData !== "undefined" && options.body instanceof FormData
      ? options.body
      : undefined
  const body = (form ? {} : (options.body ?? {})) as Record<string, unknown>
  const actionId = form ? form.get("actionId") : body.actionId
  if (typeof actionId !== "string" || !/^[0-9a-f-]{36}$/.test(actionId))
    return problem(422, "A synthetic operation UUID is required")
  const fingerprint = JSON.stringify([
    method,
    route,
    form
      ? {
          actionId,
          files: (form.getAll("file") as File[]).map((file) => [
            file.name,
            file.type,
            file.size,
          ]),
        }
      : body,
  ])
  const previous = state.receipts.get(actionId)
  if (previous)
    return previous.fingerprint === fingerprint
      ? ok(previous.body)
      : problem(409, "Synthetic operation payload changed")
  if (state.receipts.size >= 100)
    return problem(429, "Synthetic operation limit reached; reload the fixture")
  if (typeof body.title === "string" && body.title.includes("[fail]"))
    return problem(422, "The synthetic provider rejected this action")
  const remember = (value: unknown): Response => {
    state.receipts.set(actionId, { fingerprint, body: value })
    return ok(value)
  }
  const announce = (
    type: "poll" | "event" | "album",
    id: string,
    title: string
  ) =>
    appendSimulatorConnectorMessage(session, "", undefined, [
      { type, sourceId: id, name: title },
    ])
  if (method === "POST" && route === "polls") {
    if (
      typeof body.title !== "string" ||
      !body.title.trim() ||
      !Array.isArray(body.options) ||
      body.options.length < 2 ||
      body.options.length > 10 ||
      body.options.some(
        (row) => !row || typeof row.title !== "string" || !row.title.trim()
      )
    )
      return problem(422, "Enter a title and two to ten options")
    const poll: GroupMePoll = {
      id: String(++state.next),
      title: body.title.trim(),
      options: body.options.map((row, index) => ({
        id: String(index + 1),
        title: row.title.trim(),
        voteCount: 0,
        votedByMe: false,
      })),
      multipleChoice: body.multipleChoice === true,
      public: body.public === true,
      expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : "",
      closed: false,
      totalVotes: 0,
      canManage: true,
    }
    state.polls.unshift(poll)
    announce("poll", poll.id, poll.title)
    return remember(poll)
  }
  const vote = route.match(/^polls\/([^/]+)\/votes$/)
  if (method === "POST" && vote) {
    const poll = state.polls.find((row) => row.id === vote[1])
    if (!poll) return problem(404, "Synthetic poll not found")
    if (
      !Array.isArray(body.optionIds) ||
      body.optionIds.some((id) => !poll.options.some((row) => row.id === id)) ||
      (!poll.multipleChoice && body.optionIds.length > 1)
    )
      return problem(422, "Select valid poll options")
    const selected = new Set(body.optionIds)
    for (const option of poll.options) {
      option.votedByMe = selected.has(option.id)
      option.voteCount = option.votedByMe ? 1 : 0
    }
    poll.totalVotes = selected.size ? 1 : 0
    return remember(poll)
  }
  if (method === "POST" && route === "events") {
    if (
      typeof body.title !== "string" ||
      !body.title.trim() ||
      typeof body.startsAt !== "string" ||
      !Number.isFinite(Date.parse(body.startsAt))
    )
      return problem(422, "Enter an event title and start time")
    const event: GroupMeEvent = {
      id: String(++state.next),
      title: body.title.trim(),
      startsAt: body.startsAt,
      endsAt: typeof body.endsAt === "string" ? body.endsAt : "",
      description: typeof body.description === "string" ? body.description : "",
      location: typeof body.location === "string" ? body.location : "",
      timeZone: typeof body.timeZone === "string" ? body.timeZone : "UTC",
      isAllDay: body.isAllDay === true,
      videoCall: body.videoCall === true,
      reminders: Array.isArray(body.reminders) ? body.reminders : [],
      goingCount: 0,
      rsvp: null,
    }
    state.events.unshift(event)
    announce("event", event.id, event.title)
    return remember(event)
  }
  const rsvp = route.match(/^events\/([^/]+)\/rsvp$/)
  if (method === "POST" && rsvp) {
    const event = state.events.find((row) => row.id === rsvp[1])
    if (!event) return problem(404, "Synthetic event not found")
    if (body.rsvp !== "going" && body.rsvp !== "not_going")
      return problem(422, "Choose a valid RSVP")
    event.rsvp = body.rsvp
    event.goingCount = body.rsvp === "going" ? 1 : 0
    return remember(event)
  }
  if (method === "POST" && route === "albums") {
    if (typeof body.title !== "string" || !body.title.trim())
      return problem(422, "Enter an album title")
    const album: GroupMeAlbumDetail = {
      album: {
        id: String(++state.next),
        title: body.title.trim(),
        mediaCount: 0,
      },
      items: [],
      nextCursor: "",
    }
    state.albums.unshift(album)
    announce("album", album.album.id, album.album.title)
    return remember(album)
  }
  const media = route.match(/^albums\/([^/]+)\/media$/)
  if (method === "POST" && media) {
    const album = state.albums.find((row) => row.album.id === media[1])
    if (!album) return problem(404, "Synthetic album not found")
    const files =
      form
        ?.getAll("file")
        .filter((value): value is File => typeof value !== "string") ?? []
    if (
      !files.length ||
      files.length > 10 ||
      files.some((file) => !file.type.startsWith("image/")) ||
      files.reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024
    )
      return problem(422, "Choose up to ten bounded image files")
    album.items.push(
      ...files.map((file) => ({
        type: "image" as const,
        name: file.name,
        url: "/assets/integrations/groupme.png",
        sourceId: String(++state.next),
      }))
    )
    album.album.mediaCount = album.items.length
    return remember(album)
  }
  const pin = route.match(/^pins\/([^/]+)$/)
  if ((method === "POST" || method === "DELETE") && pin) {
    if (!messages().some((row) => row.messageId === pin[1]))
      return problem(404, "Synthetic message not found")
    if (method === "POST") state.pins.add(pin[1])
    else state.pins.delete(pin[1])
    return remember({ messageId: pin[1], pinned: method === "POST" })
  }
  return problem(404, "Unknown synthetic GroupMe operation")
}
