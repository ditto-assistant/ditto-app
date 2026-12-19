import { z } from "zod"
import { CompanyInviteShowcaseSchema } from "@/api/companies"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isNativePlatform } from "@/lib/platform"

export const storePageSchema = z.object({
  showcase: CompanyInviteShowcaseSchema.extend({
    theme: z.enum(["forest", "indigo", "clay", "ocean"]).optional(),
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
            z.object({ title: z.string(), description: z.string() })
          ),
        })
      )
      .optional(),
  }),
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
  expectedUserID: string
) {
  if (isNativePlatform()) throw new Error("Manage subscriptions on the web.")
  return fetchDittoAPIOrThrow(endpoint(id), setupResult, {
    method: "POST",
    expectedUserID,
    body: {
      name,
      resume,
      returnUrl: `${window.location.origin}/build/${encodeURIComponent(id)}`,
    },
  })
}
