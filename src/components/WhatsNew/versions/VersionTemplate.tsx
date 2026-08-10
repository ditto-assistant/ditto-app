import { For, Match, Switch } from "solid-js"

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

// Icons for each feature type
const FeatureIcon = (props: { type: FeatureType }) => {
  return (
    <Switch fallback={null}>
      <Match when={props.type === "new"}>
        <span>✨</span>
      </Match>
      <Match when={props.type === "improved"}>
        <span>⚡️</span>
      </Match>
      <Match when={props.type === "fixed"}>
        <span>🐛</span>
      </Match>
    </Switch>
  )
}

// Feature item component
const FeatureItem = (props: Feature) => (
  <li class={`whats-new-feature-item feature-${props.type}`}>
    <div class="whats-new-feature-icon">
      <FeatureIcon type={props.type} />
    </div>
    <div class="whats-new-feature-text">
      <h4>{props.title}</h4>
      <p>{props.description}</p>
    </div>
  </li>
)

// Section component
export const VersionSection = (props: Section) => (
  <div class="whats-new-section">
    <h3>{props.title}</h3>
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
  </div>
)

/**
 * Adding release notes for a new version:
 *
 * 1. Confirm semantic-release has bumped package.json to the released version.
 * 2. Run `bun run generate:whats-new` — it scaffolds
 *    src/components/WhatsNew/versions/<version>.json.
 * 3. Fill the JSON with user-facing notes. Shape (see schema.ts):
 *    {
 *      "sections": [
 *        {
 *          "title": "Section Title",
 *          "features": [
 *            {
 *              "type": "new", // "new" | "improved" | "fixed"
 *              "title": "Feature Title",
 *              "description": "Feature description"
 *            }
 *          ]
 *        }
 *      ]
 *    }
 *
 * That's it — versionsList.ts discovers JSON files automatically via
 * import.meta.glob and renders them with VersionNotesView + this file.
 */
