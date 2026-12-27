import { z } from "zod"

/** The one tool allowed to produce this card (backend trust binding too). */
export const PRESENT_PROVIDER_KEY_CARD_TOOL = "present_provider_key_card"

/**
 * present_provider_key_card's result (backend pkg/services/providerkeycard).
 * The backend names the provider from its key store; nothing in it is a key.
 */
export const ProviderKeyCardSchema = z
  .object({
    kind: z.literal("provider_key_card"),
    provider: z.object({
      id: z
        .string()
        .min(1)
        .max(40)
        .regex(/^[a-z0-9-]+$/),
      name: z.string().trim().min(1).max(80),
      keyUrl: z
        .string()
        .url()
        .refine((url) => url.startsWith("https://"), "an https key page"),
    }),
    replacesSavedKey: z.boolean().optional().default(false),
    /** Ties the card to its person and provider; its "saved" report echoes it. */
    binding: z.string().min(1).max(200),
  })
  .passthrough()

export type ProviderKeyCardValue = z.infer<typeof ProviderKeyCardSchema>
