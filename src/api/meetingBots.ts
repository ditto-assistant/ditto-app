import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const MeetingBotSchema = z.object({
  id: z.string(),
  kgId: z.string(),
  agentId: z.string(),
  threadId: z.string(),
  meetingUrl: z.string(),
  platform: z.string(),
  botName: z.string(),
  jiraProject: z.string(),
  createTickets: z.boolean(),
  status: z.enum([
    "queued",
    "joining",
    "waiting",
    "listening",
    "stopping",
    "ended",
    "failed",
  ]),
  error: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  segments: z.array(
    z.object({
      speaker: z.string(),
      text: z.string(),
      startSeconds: z.number(),
    })
  ),
})
export type MeetingBot = z.infer<typeof MeetingBotSchema>
export const MeetingBotsSchema = z.object({ items: z.array(MeetingBotSchema) })
export const MeetingCapabilitiesSchema = z.object({
  googleMeet: z.boolean(),
  zoom: z.boolean(),
  message: z.string(),
})

export function meetingBotsUrl(kg: string, id?: string): string {
  return `/api/v5/meeting-bots${id ? `/${encodeURIComponent(id)}` : ""}?kg=${encodeURIComponent(kg)}`
}

export function createMeetingBot(
  kg: string,
  body: {
    agentId: string
    meetingUrl: string
    jiraProject: string
    createTickets: boolean
  }
) {
  return fetchDittoAPIOrThrow(meetingBotsUrl(kg), MeetingBotSchema, {
    method: "POST",
    body,
  })
}

export function stopMeetingBot(kg: string, id: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/meeting-bots/${encodeURIComponent(id)}/stop?kg=${encodeURIComponent(kg)}`,
    MeetingBotSchema,
    { method: "POST" }
  )
}
