import { Sparkles, Wrench, Zap } from "lucide-solid"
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
