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
const FeatureItem = (props: Feature) => (
  <li class={`whats-new-feature-item feature-${props.type}`}>
    <div class="whats-new-feature-text">
      <h5>{props.title}</h5>
      <p>{props.description}</p>
    </div>
  </li>
)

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
      <h3>{props.title}</h3>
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
 * Instructions for creating a new version component:
 *
 * 1. Create a new file named V{version}.tsx
 *    (e.g., V0_11_55.tsx for version 0.11.55)
 *
 * 2. Import the necessary components:
 *    import { For } from "solid-js"
 *    import { Section, VersionSection } from './VersionTemplate';
 *
 * 3. Define your sections and features:
 *    const sections = [
 *      {
 *        title: "Section Title",
 *        features: [
 *          {
 *            type: "new",
 *            title: "Feature Title",
 *            description: "Feature description"
 *          }
 *        ]
 *      }
 *    ];
 *
 * 4. Create and export your component:
 *    const V0_11_55 = () => (
 *      <div>
 *        <For each={sections}>
 *          {(section) => <VersionSection {...section} />}
 *        </For>
 *      </div>
 *    );
 *    export default V0_11_55;
 *
 * 5. versionsList.ts discovers version files automatically.
 *    Keep headings and descriptions plain text; do not add decorative emoji.
 */
