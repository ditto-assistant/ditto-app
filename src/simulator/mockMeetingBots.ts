import type { MeetingBot } from "@/api/meetingBots"
import type { MockChatSidebarResult } from "./mockChatSidebar"

const meetings: MeetingBot[] = []

export function handleMockMeetingBots(
  path: string,
  options: { method?: string; body?: unknown }
): MockChatSidebarResult | undefined {
  const url = new URL(path, "https://simulator.invalid")
  const method = options.method ?? "GET"
  if (
    url.pathname === "/api/v5/meeting-bots/capabilities" &&
    method === "GET"
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        googleMeet: true,
        zoom: false,
        message: "Simulator preview: no real call is joined.",
      },
    }
  }
  if (url.pathname === "/api/v5/meeting-bots" && method === "GET") {
    return {
      handled: true,
      status: 200,
      body: {
        items: meetings.filter(
          (item) => item.kgId === (url.searchParams.get("kg") ?? "")
        ),
      },
    }
  }
  if (url.pathname === "/api/v5/meeting-bots" && method === "POST") {
    const body = options.body as {
      agentId: string
      meetingUrl: string
      jiraProject: string
      createTickets: boolean
    }
    const now = new Date().toISOString()
    const item: MeetingBot = {
      id: `sim-meeting-${meetings.length + 1}`,
      kgId: url.searchParams.get("kg") ?? "",
      agentId: body.agentId,
      threadId: body.agentId,
      meetingUrl: body.meetingUrl,
      platform: "google_meet",
      botName: "Ditto simulator",
      jiraProject: body.jiraProject,
      createTickets: body.createTickets,
      status: "waiting",
      error: "Simulator only: no real meeting has been joined.",
      createdAt: now,
      updatedAt: now,
      segments: [],
    }
    meetings.unshift(item)
    return { handled: true, status: 201, body: item }
  }
  const detail = url.pathname.match(/^\/api\/v5\/meeting-bots\/([^/]+)$/)
  const stop = url.pathname.match(/^\/api\/v5\/meeting-bots\/([^/]+)\/stop$/)
  const id = detail?.[1] ?? stop?.[1]
  if (id && ((detail && method === "GET") || (stop && method === "POST"))) {
    const item = meetings.find(
      (item) =>
        item.id === id && item.kgId === (url.searchParams.get("kg") ?? "")
    )
    if (!item)
      return {
        handled: true,
        status: 404,
        body: { message: "Meeting not found" },
      }
    if (stop) {
      item.status = "ended"
      item.updatedAt = new Date().toISOString()
    }
    return { handled: true, status: 200, body: item }
  }
  return undefined
}
