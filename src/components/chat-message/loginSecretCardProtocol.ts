import { z } from "zod"
import { siteHost } from "@/components/modals/Settings/secrets/loginSite"

/** The one tool allowed to produce this card (backend trust binding too). */
export const PRESENT_LOGIN_CARD_TOOL = "present_login_card"

/**
 * present_login_card's result (backend pkg/services/logincard). The service
 * name and site come from the model, so they are re-checked here as
 * untrusted text: the site must be the plain hostname the backend normalized
 * it to, and the name is plain text with no markup. Nothing in it is a
 * credential.
 *
 * They are untrusted relative to each other too: an agent following
 * injected instructions can name the card "Google" and bind it to
 * accounts-google-verify.com. `site` is the host's registrable domain (who
 * controls the site the vault will fill the login on) and
 * `service_mismatch` says the name does not name it; the card leads with
 * the site and warns on a mismatch.
 */
export const LoginSecretCardSchema = z
  .object({
    kind: z.literal("login_secret_card"),
    service: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine((name) => !/[<>`]/.test(name), "plain text"),
    host: z
      .string()
      .min(3)
      .max(253)
      .regex(/^[a-z0-9.-]+$/)
      .refine(
        (host) => host.includes(".") && siteHost(host) === host,
        "a website host"
      ),
    /** The host's registrable domain (eTLD+1); absent on an older backend. */
    site: z
      .string()
      .min(3)
      .max(253)
      .regex(/^[a-z0-9.-]+$/)
      .optional(),
    /** The backend found the service name does not name `site`. */
    service_mismatch: z.boolean().optional().default(false),
    totp: z.boolean().optional().default(false),
    /** Ties the card to its person and site; its "saved" report echoes it. */
    binding: z.string().min(1).max(200),
  })
  .passthrough()
  // The site must be the host or a parent of it: a card can never lead with
  // a domain other than the one the login is bound to.
  .refine(
    (card) =>
      card.site === undefined ||
      (card.site.includes(".") &&
        (card.host === card.site || card.host.endsWith(`.${card.site}`))),
    "site is the host's own domain"
  )

export type LoginSecretCardValue = z.infer<typeof LoginSecretCardSchema>
