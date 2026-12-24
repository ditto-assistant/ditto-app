import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { shareableAppOrigin } from "@/lib/spaceLink"

const offerURL = (userID: string) =>
  `/api/v5/users/${encodeURIComponent(userID)}/billing/newsletter-offer`
export const NewsletterOfferSchema = z.object({
  available: z.boolean(),
  eligible: z.boolean(),
  claimed: z.boolean(),
})
export function getNewsletterOffer() {
  return fetchDittoAPIOrThrow(offerURL, NewsletterOfferSchema)
}
export function claimNewsletterOffer(planKey: "solo" | "pro") {
  return fetchDittoAPIOrThrow(
    offerURL,
    z.object({ applied: z.boolean(), url: HttpsUrlSchema.optional() }),
    {
      method: "POST",
      body: {
        planKey,
        explicitConsent: true,
        returnUrl: `${shareableAppOrigin()}/settings/usage`,
      },
    }
  )
}
