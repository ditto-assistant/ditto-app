import { z } from "zod"
import { ComposioConnectionSchema } from "@/api/composio"
import { acquisitionForSetup } from "@/lib/acquisitionPrivacy"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const AcquisitionSchema = z
  .object({
    template: z.string().optional(),
    intent: z.string().optional(),
    audience: z.string().optional(),
    landing: z.string().optional(),
    utm_source: z.string().optional(),
    utm_medium: z.string().optional(),
    utm_campaign: z.string().optional(),
    utm_content: z.string().optional(),
    utm_term: z.string().optional(),
  })
  .strict()

export const TemplateRequirementSchema = z.object({
  id: z.enum(["google-docs", "notion", "google-drive"]),
  label: z.string(),
  kind: z.literal("app_connection"),
  provider: z.literal("composio"),
  toolkitSlug: z.enum(["googledocs", "notion", "googledrive"]),
  required: z.literal(true),
})

export const OnboardingTemplateSchema = z.object({
  id: z.literal("google-docs-notion"),
  version: z.union([z.literal(1), z.literal(2)]),
  name: z.string(),
  description: z.string(),
  agentName: z.string(),
  instructions: z.string(),
  requirements: z.array(TemplateRequirementSchema),
  firstPrompt: z.string(),
})

export const OnboardingRequirementSchema = TemplateRequirementSchema.extend({
  status: z.enum(["unresolved", "connected", "needs_attention"]),
  connectionId: z.string().optional(),
  accounts: z.array(
    ComposioConnectionSchema.extend({ alias: z.string().default("") })
  ),
})

export const OnboardingJourneySchema = z.object({
  id: z.string(),
  templateId: z.string(),
  templateVersion: z.number().int(),
  revision: z.number().int(),
  stage: z.enum(["setting_up", "ready", "completed"]),
  dismissed: z.boolean(),
  agentId: z.string(),
  agentName: z.string().optional(),
  acquisition: AcquisitionSchema,
  requirements: z.array(OnboardingRequirementSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const OnboardingJourneysSchema = z.object({
  journeys: z.array(OnboardingJourneySchema),
})

export type Acquisition = z.infer<typeof AcquisitionSchema>
export type OnboardingJourney = z.infer<typeof OnboardingJourneySchema>

const journeyPath = (id: string) =>
  `/api/v5/onboarding/journeys/${encodeURIComponent(id)}`

export const getTemplate = () =>
  fetchDittoAPIOrThrow(
    "/api/v5/templates/google-docs-notion",
    OnboardingTemplateSchema
  )

export const createJourney = (input: {
  acquisition: Acquisition
  idempotencyKey: string
}) =>
  fetchDittoAPIOrThrow("/api/v5/onboarding/journeys", OnboardingJourneySchema, {
    method: "POST",
    headers: { "Idempotency-Key": input.idempotencyKey },
    body: {
      templateId: "google-docs-notion",
      acquisition: acquisitionForSetup(input.acquisition),
    },
  })

export const patchJourney = (input: {
  id: string
  revision: number
  dismissed: boolean
}) =>
  fetchDittoAPIOrThrow(journeyPath(input.id), OnboardingJourneySchema, {
    method: "PATCH",
    body: { revision: input.revision, dismissed: input.dismissed },
  })

export const resolveRequirement = (input: {
  journeyId: string
  slot: string
  revision: number
  connectionId: string
}) =>
  fetchDittoAPIOrThrow(
    `${journeyPath(input.journeyId)}/requirements/${encodeURIComponent(input.slot)}/resolve`,
    OnboardingJourneySchema,
    {
      method: "POST",
      body: { revision: input.revision, connectionId: input.connectionId },
    }
  )

export const activateJourney = (input: { id: string; revision: number }) =>
  fetchDittoAPIOrThrow(
    `${journeyPath(input.id)}/activate`,
    OnboardingJourneySchema,
    { method: "POST", body: { revision: input.revision } }
  )

export const getJourney = (id: string) =>
  fetchDittoAPIOrThrow(journeyPath(id), OnboardingJourneySchema)
