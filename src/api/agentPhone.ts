import { z } from "zod"
import { projectsPath } from "@/api/projects"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Agent phone numbers (`/api/v5/chat-agents/{id}/phone`, DITTO-742): an
 * agent's own number, its call and text settings, what it should collect and
 * which memory graph the captured information is saved to, plus call/text
 * history with capture state. Every route needs the `agent_telephony` flag
 * and management authority over the agent.
 */

const seg = (value: string) => encodeURIComponent(value)
const phonePath = (agentId: string, suffix: string, kg?: string) =>
  projectsPath(`/api/v5/chat-agents/${seg(agentId)}/phone${suffix}`, kg)

export const AgentPhoneFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string().optional().default(""),
  required: z.boolean(),
})
export type AgentPhoneField = z.infer<typeof AgentPhoneFieldSchema>

export const AgentPhoneIntakeStepSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  fieldKey: z.string().optional().default(""),
  fieldLabel: z.string().optional().default(""),
  helpText: z.string().optional().default(""),
  escalateOn: z.string().optional().default(""),
  required: z.boolean().optional().default(true),
})
export type AgentPhoneIntakeStep = z.infer<typeof AgentPhoneIntakeStepSchema>

export const AgentPhoneSettingsSchema = z.object({
  enabled: z.boolean(),
  inboundVoiceEnabled: z.boolean(),
  outboundVoiceEnabled: z.boolean(),
  smsEnabled: z.boolean(),
  greeting: z.string(),
  collectionGoal: z.string(),
  collectionFields: z
    .array(AgentPhoneFieldSchema)
    .nullish()
    .transform((v) => v ?? []),
  memoryKgId: z.string(),
  voice: z.string(),
  maxCallSeconds: z.number(),
  maxConcurrentCalls: z.number(),
  outboundDailyLimit: z.number(),
  smsDailyLimit: z.number(),
  recordingEnabled: z.boolean().optional().default(false),
  recordingDisclosure: z.string().optional().default(""),
  liveNotesEnabled: z.boolean().optional().default(true),
  intakeMode: z.enum(["flexible", "scripted"]).optional().default("flexible"),
  intakeScript: z
    .array(AgentPhoneIntakeStepSchema)
    .nullish()
    .transform((v) => v ?? []),
  humanTakeoverEnabled: z.boolean().optional().default(false),
  humanTakeoverPhoneNumber: z.string().optional().default(""),
  humanTakeoverWhisper: z.string().optional().default(""),
})
export type AgentPhoneSettings = z.infer<typeof AgentPhoneSettingsSchema>

export const AgentPhoneNumberSchema = z.object({
  id: z.string(),
  phoneNumber: z.string(),
  status: z.enum([
    "provisioning",
    "active",
    "detached",
    "releasing",
    "released",
    "failed",
  ]),
  source: z.string(),
  lastError: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  voiceCapable: z.boolean(),
  smsCapable: z.boolean(),
  createdAt: z.string(),
})
export type AgentPhoneNumber = z.infer<typeof AgentPhoneNumberSchema>

export const AgentPhoneIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  severity: z.enum(["error", "warning", "info"]),
})
export type AgentPhoneIssue = z.infer<typeof AgentPhoneIssueSchema>

export const AgentPhoneSchema = z.object({
  agentId: z.string(),
  kgId: z.string(),
  revision: z.number(),
  settings: AgentPhoneSettingsSchema,
  number: AgentPhoneNumberSchema.nullable(),
  providerConfigured: z.boolean(),
  memoryWritable: z.boolean(),
  voiceReady: z.boolean(),
  outboundReady: z.boolean(),
  smsReady: z.boolean(),
  issues: z
    .array(AgentPhoneIssueSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type AgentPhone = z.infer<typeof AgentPhoneSchema>

export function getAgentPhone(
  agentId: string,
  kg?: string
): Promise<AgentPhone> {
  return fetchDittoAPIOrThrow(phonePath(agentId, "", kg), AgentPhoneSchema)
}

export function saveAgentPhone(
  agentId: string,
  settings: AgentPhoneSettings,
  expectedRevision: number,
  kg?: string
): Promise<AgentPhone> {
  return fetchDittoAPIOrThrow(phonePath(agentId, "", kg), AgentPhoneSchema, {
    method: "PUT",
    body: { ...settings, expectedRevision },
  })
}

export const AvailableNumberSchema = z.object({
  phoneNumber: z.string(),
  friendlyName: z.string(),
  locality: z.string().optional().default(""),
  region: z.string().optional().default(""),
  country: z.string(),
  voice: z.boolean(),
  sms: z.boolean(),
})
export type AvailableNumber = z.infer<typeof AvailableNumberSchema>

const AvailableNumbersSchema = z.object({
  numbers: z
    .array(AvailableNumberSchema)
    .nullish()
    .transform((v) => v ?? []),
  monthlyPrice: z.string().optional().default(""),
  priceUnit: z.string().optional().default(""),
})
export type AvailableNumbers = z.infer<typeof AvailableNumbersSchema>

export function searchPhoneNumbers(query: {
  country: string
  areaCode?: string
  contains?: string
}): Promise<AvailableNumbers> {
  const params = new URLSearchParams({ country: query.country })
  if (query.areaCode) params.set("areaCode", query.areaCode)
  if (query.contains) params.set("contains", query.contains)
  return fetchDittoAPIOrThrow(
    `/api/v5/phone/available-numbers?${params}`,
    AvailableNumbersSchema
  )
}

const PhoneProviderSchema = z.object({
  configured: z.boolean(),
  reachable: z.boolean(),
  trial: z.boolean(),
  accountStatus: z.string().optional().default(""),
  accountType: z.string().optional().default(""),
})
export type PhoneProvider = z.infer<typeof PhoneProviderSchema>

export function getPhoneProvider(): Promise<PhoneProvider> {
  return fetchDittoAPIOrThrow("/api/v5/phone/provider", PhoneProviderSchema)
}

/**
 * Give the agent a number. `idempotencyKey` must stay the same when the
 * request is retried: the backend then resumes the same purchase instead of
 * buying a second number.
 */
export function provisionAgentPhoneNumber(
  agentId: string,
  request: {
    source: "purchase" | "attach" | "reattach"
    phoneNumber?: string
    numberId?: string
    idempotencyKey: string
  },
  kg?: string
): Promise<AgentPhoneNumber> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, "/number", kg),
    AgentPhoneNumberSchema,
    { method: "POST", body: request }
  )
}

/** Stop routing the agent's number; the number is kept until released. */
export function detachAgentPhoneNumber(
  agentId: string,
  kg?: string
): Promise<AgentPhoneNumber> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, "/number", kg),
    AgentPhoneNumberSchema,
    { method: "DELETE" }
  )
}

export function releasePhoneNumber(
  numberId: string,
  confirmPhoneNumber: string
): Promise<AgentPhoneNumber> {
  return fetchDittoAPIOrThrow(
    `/api/v5/phone/numbers/${seg(numberId)}/release`,
    AgentPhoneNumberSchema,
    { method: "POST", body: { confirmPhoneNumber } }
  )
}

export const CaptureStatusSchema = z.enum([
  "none",
  "pending",
  "saving",
  "saved",
  "failed",
  "skipped",
])
export type CaptureStatus = z.infer<typeof CaptureStatusSchema>

const CapturedFieldSchema = z.object({
  key: z.string(),
  label: z.string().optional().default(""),
  value: z.string().optional().default(""),
  status: z.string(),
})

export const PhoneCaptureSchema = z.object({
  title: z.string().optional().default(""),
  summary: z.string().optional().default(""),
  fields: z
    .array(CapturedFieldSchema)
    .nullish()
    .transform((v) => v ?? []),
  followUps: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  openQuestions: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})
export type PhoneCapture = z.infer<typeof PhoneCaptureSchema>

const TranscriptTurnSchema = z.object({
  at: z.string().optional(),
  caller: z.string().optional().default(""),
  agent: z.string().optional().default(""),
})

export const AgentPhoneRecordingSchema = z.object({
  status: z.string(),
  durationSeconds: z.number().optional().default(0),
  available: z.boolean(),
  completedAt: z.string().optional(),
})
export type AgentPhoneRecording = z.infer<typeof AgentPhoneRecordingSchema>

export const AgentPhoneLiveNotesSchema = z.object({
  updatedAt: z.string().optional(),
  summary: z.string().optional().default(""),
  keyPoints: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  capturedFields: z
    .array(CapturedFieldSchema)
    .nullish()
    .transform((v) => v ?? []),
  openQuestions: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  turnCount: z.number().optional().default(0),
  fallback: z.boolean().optional(),
})
export type AgentPhoneLiveNotes = z.infer<typeof AgentPhoneLiveNotesSchema>

export const AgentPhoneScriptStepProgressSchema = z.object({
  stepId: z.string(),
  title: z.string(),
  fieldKey: z.string().optional().default(""),
  status: z.enum(["pending", "asked", "captured", "declined"]),
  value: z.string().optional().default(""),
})
export type AgentPhoneScriptStepProgress = z.infer<
  typeof AgentPhoneScriptStepProgressSchema
>

export const AgentPhoneTakeoverSchema = z.object({
  status: z.string(),
  targetPhoneNumber: z.string().optional().default(""),
  reason: z.string().optional().default(""),
  requestedBy: z.string().optional().default(""),
  requestedAt: z.string().optional(),
  completedAt: z.string().optional(),
})
export type AgentPhoneTakeover = z.infer<typeof AgentPhoneTakeoverSchema>

export const AgentPhoneCallSchema = z.object({
  id: z.string(),
  direction: z.enum(["inbound", "outbound"]),
  status: z.string(),
  outcome: z.string(),
  participant: z.string(),
  objective: z.string().optional().default(""),
  endReason: z.string().optional().default(""),
  captureStatus: CaptureStatusSchema,
  captureError: z.string().optional().default(""),
  memoryKgId: z.string(),
  memoryPairId: z.string().optional().default(""),
  durationSeconds: z.number(),
  createdAt: z.string(),
  endedAt: z.string().optional(),
  liveNotesUpdatedAt: z.string().optional(),
  recording: AgentPhoneRecordingSchema.optional(),
  liveNotes: AgentPhoneLiveNotesSchema.optional(),
  scriptProgress: z.array(AgentPhoneScriptStepProgressSchema).optional(),
  takeover: AgentPhoneTakeoverSchema.optional(),
  capture: PhoneCaptureSchema.optional(),
  transcript: z.array(TranscriptTurnSchema).optional(),
})
export type AgentPhoneCall = z.infer<typeof AgentPhoneCallSchema>

export const AgentPhoneSmsThreadSchema = z.object({
  id: z.string(),
  participant: z.string(),
  captureStatus: CaptureStatusSchema,
  captureError: z.string().optional().default(""),
  memoryKgId: z.string(),
  memoryPairId: z.string().optional().default(""),
  openedAt: z.string(),
  lastMessageAt: z.string(),
  closedAt: z.string().optional(),
  capture: PhoneCaptureSchema.optional(),
})
export type AgentPhoneSmsThread = z.infer<typeof AgentPhoneSmsThreadSchema>

const AgentPhoneHistorySchema = z.object({
  calls: z
    .array(AgentPhoneCallSchema)
    .nullish()
    .transform((v) => v ?? []),
  smsThreads: z
    .array(AgentPhoneSmsThreadSchema)
    .nullish()
    .transform((v) => v ?? []),
})
export type AgentPhoneHistory = z.infer<typeof AgentPhoneHistorySchema>

export function getAgentPhoneHistory(
  agentId: string,
  kg?: string
): Promise<AgentPhoneHistory> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, "/history", kg),
    AgentPhoneHistorySchema
  )
}

const SmsMessageSchema = z.object({
  id: z.string(),
  direction: z.enum(["inbound", "outbound"]),
  body: z.string(),
  status: z.string(),
  errorCode: z.string().optional().default(""),
  createdAt: z.string(),
})
export type SmsMessage = z.infer<typeof SmsMessageSchema>

const SmsThreadMessagesSchema = z.object({
  thread: AgentPhoneSmsThreadSchema,
  messages: z
    .array(SmsMessageSchema)
    .nullish()
    .transform((v) => v ?? []),
})

export function getAgentPhoneThreadMessages(
  agentId: string,
  threadId: string,
  kg?: string
) {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/sms-threads/${seg(threadId)}/messages`, kg),
    SmsThreadMessagesSchema
  )
}

/** Place an outbound call. Keep `idempotencyKey` stable across retries. */
export function placeAgentPhoneCall(
  agentId: string,
  request: { to: string; objective: string; idempotencyKey: string },
  kg?: string
): Promise<AgentPhoneCall> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, "/calls", kg),
    AgentPhoneCallSchema,
    { method: "POST", body: request }
  )
}

export function endAgentPhoneCall(
  agentId: string,
  callId: string,
  kg?: string
): Promise<AgentPhoneCall> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/calls/${seg(callId)}/end`, kg),
    AgentPhoneCallSchema,
    { method: "POST" }
  )
}

/** Poll one call for live notes, intake script progress and transcript turns. */
export function getAgentPhoneCall(
  agentId: string,
  callId: string,
  kg?: string
): Promise<AgentPhoneCall> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/calls/${seg(callId)}`, kg),
    AgentPhoneCallSchema
  )
}

/** Redirect an active AI call to a human phone number with a whisper briefing. */
export function takeoverAgentPhoneCall(
  agentId: string,
  callId: string,
  request: { targetPhoneNumber?: string; reason?: string },
  kg?: string
): Promise<AgentPhoneCall> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/calls/${seg(callId)}/takeover`, kg),
    AgentPhoneCallSchema,
    { method: "POST", body: request }
  )
}

/** Fetch the authenticated dual-channel MP3 recording blob for a completed call. */
export async function fetchAgentPhoneCallRecordingBlob(
  agentId: string,
  callId: string,
  kg?: string
): Promise<Blob> {
  const response = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}${phonePath(agentId, `/calls/${seg(callId)}/recording`, kg)}`
  )
  if (!response.ok) {
    throw new Error(`Recording fetch failed (${response.status})`)
  }
  return response.blob()
}

export function retryAgentPhoneCallCapture(
  agentId: string,
  callId: string,
  kg?: string
): Promise<AgentPhoneCall> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/calls/${seg(callId)}/retry-capture`, kg),
    AgentPhoneCallSchema,
    { method: "POST" }
  )
}

export function retryAgentPhoneSmsCapture(
  agentId: string,
  threadId: string,
  kg?: string
): Promise<AgentPhoneSmsThread> {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, `/sms-threads/${seg(threadId)}/retry-capture`, kg),
    AgentPhoneSmsThreadSchema,
    { method: "POST" }
  )
}

const SentMessageSchema = z.object({
  id: z.string(),
  status: z.string(),
  to: z.string(),
  threadId: z.string(),
})

/** Send a text from the agent's number. Keep `idempotencyKey` stable. */
export function sendAgentPhoneMessage(
  agentId: string,
  request: { to: string; body: string; idempotencyKey: string },
  kg?: string
) {
  return fetchDittoAPIOrThrow(
    phonePath(agentId, "/messages", kg),
    SentMessageSchema,
    { method: "POST", body: request }
  )
}

const WritableGraphSchema = z.object({
  kgID: z.string(),
  name: z.string(),
  isMain: z.boolean(),
  role: z.string().optional().default(""),
})
export type WritableGraph = z.infer<typeof WritableGraphSchema>

/** Graphs the caller can save memories to (memory destination picker). */
export function listWritableGraphs(): Promise<WritableGraph[]> {
  return fetchDittoAPIOrThrow(
    "/api/v5/graphs/writable",
    z.object({
      graphs: z
        .array(WritableGraphSchema)
        .nullish()
        .transform((v) => v ?? []),
    })
  ).then((r) => r.graphs)
}

/** A fresh idempotency key for one user intent (buy, call, text). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID()
}
