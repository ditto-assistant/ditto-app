import { z } from "zod"

/**
 * Capability manifest — the single source of truth for "what Ditto can do".
 *
 * One {@link Capability} describes one user-facing feature: what it is, what
 * it's for, how to reach it, and example natural-language queries that should
 * surface it. The manifest is authored as prose in `prose.ts`, merged with
 * metadata derived from existing registries (e.g. the Settings nav) by
 * `scripts/build-capability-manifest.ts`, and emitted to
 * `manifest.generated.json`.
 *
 * Three consumers read the generated manifest:
 *   1. The frontend — Quick Search (⌘K) "Features" group + the "What can Ditto
 *      do?" discovery panel.
 *   2. The backend — a compact capability index injected into the agent system
 *      prompt + the `discover_capabilities` retrieval tool.
 *   3. Docs / future tooling.
 *
 * Keep this schema and the backend `pkg/capabilities` struct in sync.
 */

export const CapabilityKind = z.enum([
  // A tab inside the Settings modal (deep-linkable via /settings/<id>).
  "settings-tab",
  // Something the agent does on the user's behalf during a chat (image
  // generation, web search, running code agents, Google integrations…).
  "agent-tool",
  // A third-party integration the user connects (GitHub, Gmail, MCP clients…).
  "integration",
  // A direct user action in the UI (attach files, record voice, switch model…).
  "action",
  // A top-level screen / surface.
  "screen",
  // A conceptual explainer of how Ditto works (memory, knowledge graph,
  // retrieval, privacy, pricing…). Not a clickable feature — answers
  // "how does X work?" questions without exposing implementation details.
  "concept",
])
export type CapabilityKind = z.infer<typeof CapabilityKind>

export const CapabilityCategory = z.enum([
  "chat",
  "memory",
  "code",
  "integrations",
  "files",
  "voice",
  "models",
  "account",
  "discovery",
  // How Ditto works under the hood, explained for users (no source code).
  "about",
])
export type CapabilityCategory = z.infer<typeof CapabilityCategory>

export const Platform = z.enum(["web", "ios", "android"])
export type Platform = z.infer<typeof Platform>

export const CapabilityAvailability = z.enum([
  "shipped",
  "conditional",
  "internal",
  "planned",
])
export type CapabilityAvailability = z.infer<typeof CapabilityAvailability>

export const CapabilitySchema = z.object({
  /** Stable, dotted, kebab-case id, e.g. "memory.passport-export". */
  id: z.string().min(1),
  /** Short human title, e.g. "Export your memory (Passport)". */
  title: z.string().min(1),
  /** One-line, user-facing description of what the feature does. */
  summary: z.string().min(1),
  /** Documented release state, not verification of access for this account. */
  availability: CapabilityAvailability,
  /** Qualifications beyond the machine-readable requirements below. */
  constraints: z.array(z.string()).default([]),
  category: CapabilityCategory,
  kind: CapabilityKind,
  /**
   * In-app deep link, e.g. "/settings/passport". For settings-tab capabilities
   * this is derived automatically. Consumed by Quick Search and the
   * `ui.navigate` handoff so Ditto can take the user straight there.
   */
  deepLink: z.string().optional(),
  /** Natural-language phrasings that should surface this capability. */
  exampleQueries: z.array(z.string()).default([]),
  /** Step-by-step instructions Ditto can read back when walking a user through. */
  howTo: z.array(z.string()).default([]),
  /** Extra search terms / synonyms (merged with Settings-nav aliases). */
  keywords: z.array(z.string()).default([]),
  /** Gating, e.g. ["authenticated"], ["plan:pro"], ["github-connected"]. */
  requires: z.array(z.string()).default([]),
  /** At least one of these gates must be enabled (Settings uses OR semantics). */
  requiresAny: z.array(z.string()).default([]),
  /** Platforms where the capability is available. */
  platforms: z.array(Platform).default(["web", "ios", "android"]),
  /** Provenance for the drift check: "settingsNav" | "curated". */
  source: z.string().min(1),
})
export type Capability = z.infer<typeof CapabilitySchema>

export const CapabilityManifestSchema = z.object({
  /** Manifest schema version — bump on breaking shape changes. */
  version: z.string().min(1),
  /** Which registries/sources fed this build (for transparency). */
  generatedFrom: z.array(z.string()).default([]),
  capabilities: z.array(CapabilitySchema).min(1),
})
export type CapabilityManifest = z.infer<typeof CapabilityManifestSchema>

export const MANIFEST_VERSION = "2"
