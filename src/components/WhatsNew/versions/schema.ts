import { z } from "zod"

/**
 * Schema for the per-version release-notes JSON files in this directory
 * (`<x.y.z>.json`). Mirrors the `Feature`/`Section` interfaces in
 * `VersionTemplate.tsx`, which remains the only rendering code.
 *
 * Validation runs in dev/test builds when a version's JSON chunk is
 * lazy-loaded (see `versionsList.ts`) and across all files in
 * `schema.test.ts`; production builds skip the parse.
 */
export const FeatureSchema = z.object({
  type: z.enum(["new", "improved", "fixed"]),
  title: z.string().min(1),
  description: z.string().min(1),
})

export const SectionSchema = z.object({
  title: z.string().min(1),
  features: z.array(FeatureSchema).min(1),
})

export const VersionNotesSchema = z.object({
  sections: z.array(SectionSchema).min(1),
})

export type VersionNotes = z.infer<typeof VersionNotesSchema>
