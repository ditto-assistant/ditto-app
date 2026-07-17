import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..")

const readRepoFile = (root: string, path: string) =>
  readFileSync(join(root, path), "utf8")

const stringLiterals = (source: string) =>
  new Set([...source.matchAll(/"([^"]+)"/g)].map((match) => match[1]))

const sorted = (values: Set<string>) => [...values].sort()

const compareSets = (
  label: string,
  actual: Set<string>,
  expected: Set<string>
) => {
  const missing = sorted(
    new Set([...expected].filter((value) => !actual.has(value)))
  )
  const extra = sorted(
    new Set([...actual].filter((value) => !expected.has(value)))
  )
  const errors: string[] = []

  if (missing.length > 0) {
    errors.push(`${label} is missing: ${missing.join(", ")}`)
  }
  if (extra.length > 0) {
    errors.push(`${label} has unknown tabs: ${extra.join(", ")}`)
  }

  return errors
}

const settingsSurfaceTabs = (root: string) => {
  const source = readRepoFile(root, "src/hooks/useHomeScreen.ts")
  const block = source.match(
    /export type SettingsSurfaceTab =([\s\S]*?)export const normalizeSettingsSurfaceTab/
  )?.[1]
  if (!block) throw new Error("SettingsSurfaceTab union not found")
  return stringLiterals(block)
}

const normalizeCases = (root: string) => {
  const source = readRepoFile(root, "src/hooks/useHomeScreen.ts")
  const block = source.match(/switch \(value\) \{([\s\S]*?)\s+default:/)?.[1]
  if (!block) throw new Error("normalizeSettingsSurfaceTab switch not found")
  return new Set(
    [...block.matchAll(/case "([^"]+)":/g)].map((match) => match[1])
  )
}

const settingsNavIDs = (root: string) => {
  const source = readRepoFile(
    root,
    "src/components/modals/Settings/settingsNav.tsx"
  )
  return new Set(
    [...source.matchAll(/\bid:\s*"([^"]+)"/g)].map((match) => match[1])
  )
}

const tabContentCases = (root: string) => {
  const source = readRepoFile(
    root,
    "src/components/modals/Settings/Settings.tsx"
  )
  const block = source.match(
    /const tabContent = \(tabId: string\) => \{([\s\S]*?)\n  \}/
  )?.[1]
  if (!block) throw new Error("Settings tabContent switch not found")
  return new Set(
    [...block.matchAll(/case "([^"]+)":/g)].map((match) => match[1])
  )
}

const switchMatchTabs = (root: string) => {
  const source = readRepoFile(
    root,
    "src/components/modals/Settings/Settings.tsx"
  )
  return new Set(
    [...source.matchAll(/settingsSurfaceTab\(\) === "([^"]+)"/g)].map(
      (match) => match[1]
    )
  )
}

const proseTabs = (root: string) => {
  const source = readRepoFile(root, "src/capabilities/prose.ts")
  return new Set(
    [...source.matchAll(/\btab:\s*"([^"]+)"/g)].map((match) => match[1])
  )
}

export const checkSettingsTabWiring = (root = DEFAULT_ROOT) => {
  const tabs = settingsSurfaceTabs(root)
  const normalizedSettingsTabs = new Set(
    [...normalizeCases(root)].filter((value) => tabs.has(value))
  )

  return [
    ...compareSets("settingsNavItems", settingsNavIDs(root), tabs),
    ...compareSets("normalizeSettingsSurfaceTab", normalizedSettingsTabs, tabs),
    ...compareSets("tabContent", tabContentCases(root), tabs),
    ...compareSets("Switch Match", switchMatchTabs(root), tabs),
    ...compareSets("settingsTabProse", proseTabs(root), tabs),
  ]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkSettingsTabWiring()
  if (errors.length > 0) {
    console.error("Settings tab wiring drift detected:\n")
    for (const error of errors) console.error(`  - ${error}`)
    process.exit(1)
  }
  console.log("Settings tab wiring is complete.")
}
