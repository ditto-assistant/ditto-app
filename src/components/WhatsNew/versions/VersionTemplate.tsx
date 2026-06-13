import { Sparkles, Wrench, Zap } from "lucide-solid"
import { For, Match, Switch } from "solid-js"
import { type Component } from "solid-js"

// Feature types
export type FeatureType = "new" | "improved" | "fixed"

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

export type ReleaseNotesComponent = Component & {
  releaseSections?: Section[]
}

export const featureTypeLabels: Record<FeatureType, string> = {
  new: "New",
  improved: "Improved",
  fixed: "Fixed",
}

export const releaseSectionId = (title: string, prefix = "release") =>
  `${prefix}-${title
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`

export const featureCountLabel = (count: number) =>
  count === 1 ? "1 update" : `${count} updates`

export function withReleaseSections(
  component: Component,
  sections: Section[]
): ReleaseNotesComponent {
  const releaseComponent = component as ReleaseNotesComponent
  releaseComponent.releaseSections = sections
  return releaseComponent
}

// Icons for each feature type
const FeatureIcon = (props: { type: FeatureType }) => {
  return (
    <Switch fallback={null}>
      <Match when={props.type === "new"}>
        <Sparkles class="h-4 w-4" aria-hidden="true" />
      </Match>
      <Match when={props.type === "improved"}>
        <Zap class="h-4 w-4" aria-hidden="true" />
      </Match>
      <Match when={props.type === "fixed"}>
        <Wrench class="h-4 w-4" aria-hidden="true" />
      </Match>
    </Switch>
  )
}

// Feature item component
const FeatureItem = (props: Feature) => (
  <li class={`whats-new-feature-item feature-${props.type}`}>
    <div class="whats-new-feature-icon" aria-hidden="true">
      <FeatureIcon type={props.type} />
    </div>
    <div class="whats-new-feature-text">
      <span class="whats-new-feature-type">
        {featureTypeLabels[props.type]}
      </span>
      <h4>{props.title}</h4>
      <p>{props.description}</p>
    </div>
  </li>
)

// Section component
export const VersionSection = (props: Section & { anchorPrefix?: string }) => {
  const sectionId = () => releaseSectionId(props.title, props.anchorPrefix)

  return (
    <section
      id={sectionId()}
      class="whats-new-section"
      aria-labelledby={`${sectionId()}-heading`}
    >
      <div class="whats-new-section-heading">
        <h3 id={`${sectionId()}-heading`}>{props.title}</h3>
        <span>{featureCountLabel(props.features.length)}</span>
      </div>
      <ul class="whats-new-feature-list">
        <For each={props.features}>
          {(feature) => (
            <FeatureItem
              type={feature.type}
              title={feature.title}
              description={feature.description}
            />
          )}
        </For>
      </ul>
    </section>
  )
}

export const ReleaseNotesContent = (props: {
  sections: Section[]
  version?: string
}) => {
  const anchorPrefix = () =>
    props.version
      ? `release-${props.version.replace(/[^a-z0-9]+/gi, "-")}`
      : "release"

  return (
    <div class="whats-new-version-stack">
      <For each={props.sections}>
        {(section) => (
          <VersionSection {...section} anchorPrefix={anchorPrefix()} />
        )}
      </For>
    </div>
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
 * 5. Add the component to the imports and versionComponents map in WhatsNew.tsx:
 *    import V0_11_55 from './versions/V0_11_55';
 *    const versionComponents = {
 *      '0.11.55': V0_11_55,
 *      // Other versions...
 *    };
 */
