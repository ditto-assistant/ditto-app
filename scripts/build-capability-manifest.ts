#!/usr/bin/env bun
/**
 * Builds src/capabilities/manifest.generated.json — the single source of truth
 * for "what Ditto can do".
 *
 * It merges two inputs:
 *   1. Machine-derived metadata for each Settings tab, parsed straight out of
 *      `settingsNav.tsx` (id, label, pageTitle, aliases) so labels/aliases never
 *      drift from the real nav.
 *   2. Human-authored prose from `src/capabilities/prose.ts`.
 *
 * Run modes:
 *   bun scripts/build-capability-manifest.ts          # write the manifest
 *   bun scripts/build-capability-manifest.ts --check   # CI: fail if stale or
 *                                                       # if a Settings tab has
 *                                                       # no prose entry
 *
 * The drift guard is the point: adding a Settings tab without a prose entry —
 * or editing one without regenerating — fails CI. This file is the enforced
 * "fifth place" referenced in CLAUDE.md's "Adding a Settings tab" checklist.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { SETTINGS_TAB_FEATURE_FLAGS } from "../src/lib/settingsFeatureFlags"
import { navigationPathForTab } from "../src/lib/navigationSpaces"
import {
  type Capability,
  type CapabilityManifest,
  CapabilityManifestSchema,
  CapabilitySchema,
  MANIFEST_VERSION,
} from "../src/capabilities/schema"
import {
  type AuthoredCapability,
  curatedCapabilities,
  settingsTabProse,
} from "../src/capabilities/prose"

const ROOT = join(import.meta.dir, "..")
const SETTINGS_NAV = join(
  ROOT,
  "src/components/modals/Settings/settingsNav.tsx"
)
const OUT = join(ROOT, "src/capabilities/manifest.generated.json")

type NavItem = {
  id: string
  label: string
  pageTitle?: string
  aliases: string[]
}

/**
 * Parse settingsNav.tsx textually (it's a .tsx full of JSX icon elements, so we
 * avoid importing it). Tolerant by design: a parse miss surfaces as a missing
 * tab in the coverage check rather than a silent drop.
 */
function parseSettingsNav(): NavItem[] {
  const src = readFileSync(SETTINGS_NAV, "utf8")
  const items: NavItem[] = []
  // Each nav object starts at `id: "<x>"` (optionally `... as const`). Slice
  // from one id marker to the next and pull fields out of that window.
  const idRe = /id:\s*"([^"]+)"/g
  const matches = [...src.matchAll(idRe)]
  for (let i = 0; i < matches.length; i++) {
    const id = matches[i][1]
    const start = matches[i].index ?? 0
    const end = matches[i + 1]?.index ?? src.length
    const block = src.slice(start, end)

    // Labels are source-language literals wrapped in msg() for extraction.
    // Accept the legacy bare literal too so the generator remains compatible
    // while Settings entries are migrated incrementally.
    const label = block.match(/label:\s*(?:msg\(\s*)?"([^"]+)"/)?.[1] ?? id
    const pageTitle = block.match(/pageTitle:\s*(?:msg\(\s*)?"([^"]+)"/)?.[1]

    const aliasesBlock = block.match(/aliases:\s*\[([\s\S]*?)\]/)?.[1] ?? ""
    const aliases = [...aliasesBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1])

    items.push({ id, label, pageTitle, aliases })
  }
  return items
}

function uniq(values: string[]): string[] {
  return [...new Set(values.filter((v) => v && v.trim().length > 0))]
}

export function build(curated: AuthoredCapability[] = curatedCapabilities): {
  manifest: CapabilityManifest
  errors: string[]
} {
  const errors: string[] = []
  const nav = parseSettingsNav()
  const navById = new Map(nav.map((n) => [n.id, n]))
  const capabilities: Capability[] = []

  // --- Settings-tab capabilities: derive metadata, merge prose ---
  const proseTabs = new Set<string>(settingsTabProse.map((p) => p.tab))
  for (const item of nav) {
    if (!proseTabs.has(item.id)) {
      errors.push(
        `Settings tab "${item.id}" has no prose entry in src/capabilities/prose.ts ` +
          `(add an AuthoredSettingsTab with tab: "${item.id}").`
      )
    }
  }
  for (const p of settingsTabProse) {
    const navItem = navById.get(p.tab)
    if (!navItem) {
      errors.push(
        `prose.ts references Settings tab "${p.tab}" which does not exist in settingsNav.tsx.`
      )
      continue
    }
    const requires = p.requires ?? []
    const requiresAny = (SETTINGS_TAB_FEATURE_FLAGS[p.tab] ?? []).map(
      (flag) => `feature:${flag}`
    )
    capabilities.push(
      CapabilitySchema.parse({
        availability:
          p.availability ??
          (requires.length || requiresAny.length ? "conditional" : "shipped"),
        constraints: p.constraints ?? [],
        id: `settings.${p.tab}`,
        title: navItem.pageTitle ?? navItem.label,
        summary: p.summary,
        category: p.category,
        kind: "settings-tab",
        deepLink: navigationPathForTab(p.tab),
        exampleQueries: p.exampleQueries,
        howTo: p.howTo ?? [],
        keywords: uniq([
          navItem.label.toLowerCase(),
          p.tab,
          ...navItem.aliases,
          ...(p.keywords ?? []),
        ]),
        requires,
        requiresAny,
        platforms: p.platforms ?? ["web", "ios", "android"],
        source: "settingsNav",
      })
    )
  }

  // --- Curated capabilities (fully authored) ---
  for (const c of curated) {
    capabilities.push(
      CapabilitySchema.parse({
        ...c,
        availability:
          c.availability ??
          (c.requires?.length || c.requiresAny?.length
            ? "conditional"
            : "shipped"),
        constraints: c.constraints ?? [],
        howTo: c.howTo ?? [],
        keywords: uniq(c.keywords ?? []),
        requires: c.requires ?? [],
        platforms: c.platforms ?? ["web", "ios", "android"],
        source: "curated",
      })
    )
  }

  // Stable order → clean diffs.
  capabilities.sort((a, b) => a.id.localeCompare(b.id))

  // Duplicate-id guard.
  const seen = new Set<string>()
  for (const c of capabilities) {
    if (seen.has(c.id)) errors.push(`Duplicate capability id "${c.id}".`)
    seen.add(c.id)
  }

  const manifest = CapabilityManifestSchema.parse({
    version: MANIFEST_VERSION,
    generatedFrom: ["settingsNav.tsx", "settingsFeatureFlags.ts", "prose.ts"],
    capabilities,
  })

  return { manifest, errors }
}

function main() {
  const check = process.argv.includes("--check")
  const { manifest, errors } = build()

  if (errors.length > 0) {
    console.error("✖ Capability manifest coverage errors:\n")
    for (const e of errors) console.error("  - " + e)
    process.exit(1)
  }

  const serialized = JSON.stringify(manifest, null, 2) + "\n"

  if (check) {
    let current = ""
    try {
      current = readFileSync(OUT, "utf8")
    } catch {
      // missing file → treated as stale below
    }
    if (current !== serialized) {
      console.error(
        "✖ manifest.generated.json is out of date.\n" +
          "  Run: bun run capabilities:build"
      )
      process.exit(1)
    }
    console.log(
      `✓ Capability manifest up to date (${manifest.capabilities.length} capabilities).`
    )
    return
  }

  writeFileSync(OUT, serialized)
  console.log(`✓ Wrote ${OUT} (${manifest.capabilities.length} capabilities).`)
}

if (import.meta.main) main()
