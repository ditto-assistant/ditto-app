import { createMemo, For } from "solid-js"
import { msg, useT } from "@/i18n"

// Feature types
type FeatureType = "new" | "improved" | "fixed"

// Feature item interface
export interface Feature {
  type: FeatureType
  title: string
  description: string
}

// Section interface
export interface Section {
  title: string
  features: Feature[]
}

// Preserve every entry while presenting its category once per related group.
const FeatureItem = (props: Feature) => {
  const t = useT()
  return (
    <li class={`whats-new-feature-item feature-${props.type}`}>
      <div class="whats-new-feature-text">
        <h5>{t(props.title)}</h5>
        <p>{t(props.description)}</p>
      </div>
    </li>
  )
}

export const VersionSection = (props: Section) => {
  const t = useT()
  const groups = createMemo(() => {
    const result: { type: FeatureType; features: Feature[] }[] = []
    for (const feature of props.features) {
      const group = result.find((candidate) => candidate.type === feature.type)
      if (group) group.features.push(feature)
      else result.push({ type: feature.type, features: [feature] })
    }
    return result
  })
  const label = (type: FeatureType): string => {
    switch (type) {
      case "new":
        return t(msg("New"))
      case "improved":
        return t(msg("Improved"))
      case "fixed":
        return t(msg("Fixed"))
    }
  }

  return (
    <section class="whats-new-section">
      <h3>{t(props.title)}</h3>
      <For each={groups()}>
        {(group) => (
          <div class="whats-new-feature-group">
            <h4 class="whats-new-feature-type">{label(group.type)}</h4>
            <ul class="whats-new-feature-list">
              <For each={group.features}>
                {(feature) => (
                  <FeatureItem
                    type={feature.type}
                    title={feature.title}
                    description={feature.description}
                  />
                )}
              </For>
            </ul>
          </div>
        )}
      </For>
    </section>
  )
}

/**
 * Adding release notes for a new version:
 *
 * 1. semantic-release bumps package.json on each releasable merge to main; do
 *    not change the version in a release-notes PR.
 * 2. Run `bun run generate:whats-new` — it scaffolds
 *    src/components/WhatsNew/versions/<version>.json for package.json's version.
 * 3. Fill the JSON with user-facing notes (shape in schema.ts). `type` is
 *    "new" | "improved" | "fixed". Keep headings and descriptions plain text;
 *    do not add decorative emoji.
 *
 * versionsList.ts discovers JSON files automatically via Vite glob imports and
 * renders them with VersionNotesView + this file.
 */
