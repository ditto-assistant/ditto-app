import { z } from "zod"

/**
 * A backend-supplied URL the app navigates to (checkout, portal, setup,
 * invoice). `z.string().url()` alone accepts `javascript:` and `http:`.
 */
export const HttpsUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:"
    } catch {
      return false
    }
  }, "Expected an https URL")
