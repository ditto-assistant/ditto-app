import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Feature flag that gates the surface and the endpoint. */
export const FLAG_ROAST_RECEIPTS = "roast_receipts"

export const ROAST_INTENSITIES = ["gentle", "spicy", "unhinged"] as const
export type RoastIntensity = (typeof ROAST_INTENSITIES)[number]

/** Languages the roast can be written in; keys match backend roast.Languages. */
export const ROAST_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "pt-BR", name: "Português (BR)" },
  { code: "ko", name: "한국어" },
  { code: "ja", name: "日本語" },
  { code: "ar", name: "العربية" },
] as const
export type RoastLanguage = (typeof ROAST_LANGUAGES)[number]["code"]

export const isRtlRoastLanguage = (code: string) => code === "ar"

/** The app locale when the roast speaks it, English otherwise. */
export function defaultRoastLanguage(locale: string): RoastLanguage {
  const exact = ROAST_LANGUAGES.find((l) => l.code === locale)
  if (exact) return exact.code
  const base = locale.split("-")[0]
  if (base === "pt") return "pt-BR"
  return ROAST_LANGUAGES.find((l) => l.code === base)?.code ?? "en"
}

// Mirrors backend roast.Receipt. Every field is copied from the stored memory
// on the server, never from model output.
export const RoastReceiptSchema = z.object({
  pairId: z.string(),
  date: z.string(),
  source: z.string(),
  snippet: z.string(),
})
export type RoastReceipt = z.infer<typeof RoastReceiptSchema>

export const RoastJabSchema = z.object({
  n: z.number().int(),
  text: z.string(),
  receipts: z.array(RoastReceiptSchema).min(1),
})
export type RoastJab = z.infer<typeof RoastJabSchema>

// Mirrors backend roast.Result (POST /api/v5/roast).
export const RoastResultSchema = z.object({
  intensity: z.enum(ROAST_INTENSITIES),
  language: z.string(),
  jabs: z.array(RoastJabSchema),
  sampled: z.number().int(),
  withheld: z.number().int(),
  dropped: z.number().int(),
  generatedAt: z.string(),
})
export type RoastResult = z.infer<typeof RoastResultSchema>

export interface RoastRequest {
  intensity: RoastIntensity
  language: RoastLanguage
  includeSensitive: boolean
}

/** Roast the person from the active graph ("" or undefined = personal Main). */
export function requestRoast(req: RoastRequest, kgID?: string) {
  const query = kgID ? `?graph=${encodeURIComponent(kgID)}` : ""
  return fetchDittoAPIOrThrow(`/api/v5/roast${query}`, RoastResultSchema, {
    method: "POST",
    body: req,
  })
}
