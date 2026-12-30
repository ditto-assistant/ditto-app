import { AccessibleKnowledgeGraphsResponseSchema } from "./accessibleKnowledgeGraphs"
import { type PaygAutoTopupTerms, PaygQuoteSchema } from "./payg"
import { z } from "zod"
import { CompanyInviteShowcaseSchema } from "@/api/companies"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isNativePlatform } from "@/lib/platform"

export const storePageSchema = z.object({
  showcase: CompanyInviteShowcaseSchema.extend({
    theme: z.enum(["forest", "indigo", "clay", "ocean"]).optional(),
    demos: z
      .array(
        z.object({
          title: z.string(),
          agent: z.string(),
          prompt: z.string(),
          response: z.string(),
        })
      )
      .optional(),
    testimonials: z
      .array(z.object({ quote: z.string(), attribution: z.string() }))
      .optional(),
    sections: z
      .array(
        z.object({
          kind: z.enum([
            "agents",
            "connectors",
            "steps",
            "benefits",
            "examples",
            "faq",
          ]),
          title: z.string(),
          items: z.array(
            z.object({
              title: z.string(),
              description: z.string(),
              avatar: z
                .object({
                  color: z.string().optional(),
                  shape: z.string().optional(),
                  outfit: z.string().optional(),
                  variant: z.number().int().min(0).max(13439),
                })
                .optional(),
            })
          ),
        })
      )
      .optional(),
  }),
  flexAvailable: z.boolean().optional(),
  flexCents: z.number().int().positive().optional(),
  monthlyCents: z.number().int().positive(),
  spaces: z
    .array(
      z.object({
        agents: z.number(),
        docs: z.number(),
        workflows: z.number(),
        schedules: z.number(),
      })
    )
    .min(1),
})
export const setupResult = z.union([
  z.object({ quote: PaygQuoteSchema }),
  z.object({ slug: z.string().min(1) }),
  z.object({ checkout: HttpsUrlSchema }),
  z.object({ pending: z.literal(true) }),
])
const endpoint = (id: string) => `/api/v5/storefronts/${encodeURIComponent(id)}`
export function getStorePage(id: string) {
  return fetchDittoAPIOrThrow(endpoint(id), storePageSchema, { method: "GET" })
}
export function startSetup(
  id: string,
  name: string,
  resume: boolean,
  expectedUserID: string,
  flex?: { personal: true; quoteId?: string; autoTopup?: PaygAutoTopupTerms }
) {
  if (isNativePlatform()) throw new Error("Manage subscriptions on the web.")
  return fetchDittoAPIOrThrow(endpoint(id), setupResult, {
    method: "POST",
    expectedUserID,
    body: {
      ...flex,
      name,
      resume,
      returnUrl: `${window.location.origin}/build/${encodeURIComponent(id)}`,
    },
  })
}

export function installedGraphs(expectedUserID: string) {
  return fetchDittoAPIOrThrow(
    "/api/v5/knowledge-graphs",
    AccessibleKnowledgeGraphsResponseSchema,
    { method: "GET", expectedUserID }
  )
}
