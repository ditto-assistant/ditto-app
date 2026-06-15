import { For, mergeProps, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { version as appVersion } from "../../../package.json"
import "./WhatsNew.css"
import { ModalId } from "@/hooks/useModal"
import {
  featureCountLabel,
  type FeatureType,
  type ReleaseNotesComponent,
  releaseSectionId,
  type Section,
} from "./versions/VersionTemplate"
// Import all version components
import V0_11_54 from "./versions/V0_11_54"
import V0_11_55 from "./versions/V0_11_55"
import V0_11_56 from "./versions/V0_11_56"
import V0_11_57 from "./versions/V0_11_57"
import V0_11_58 from "./versions/V0_11_58"
import V0_11_60 from "./versions/V0_11_60"
import V0_11_61 from "./versions/V0_11_61"
import V0_11_62 from "./versions/V0_11_62"
import V0_11_63 from "./versions/V0_11_63"
import V0_11_64 from "./versions/V0_11_64"
import V0_11_65 from "./versions/V0_11_65"
import V0_11_66 from "./versions/V0_11_66"
import V0_12_0 from "./versions/V0_12_0"
import V0_12_1 from "./versions/V0_12_1"
import V0_13_0 from "./versions/V0_13_0"
import V0_13_1 from "./versions/V0_13_1"
import V0_14_0 from "./versions/V0_14_0"
import V0_14_1 from "./versions/V0_14_1"
import V0_14_2 from "./versions/V0_14_2"
import V0_14_3 from "./versions/V0_14_3"
import V0_14_4 from "./versions/V0_14_4"
import V0_14_5 from "./versions/V0_14_5"
import V0_14_6 from "./versions/V0_14_6"
import V0_15_0 from "./versions/V0_15_0"
import V0_15_1 from "./versions/V0_15_1"
import V0_15_2 from "./versions/V0_15_2"
import V0_15_3 from "./versions/V0_15_3"
import V0_15_4 from "./versions/V0_15_4"
import V0_15_5 from "./versions/V0_15_5"
import V0_15_6 from "./versions/V0_15_6"
import V0_15_7 from "./versions/V0_15_7"
import V0_16_0 from "./versions/V0_16_0"
import V0_16_1 from "./versions/V0_16_1"
import V0_16_2 from "./versions/V0_16_2"
import V0_16_3 from "./versions/V0_16_3"
import V0_17_0 from "./versions/V0_17_0"
import V0_17_1 from "./versions/V0_17_1"
import V0_17_2 from "./versions/V0_17_2"
import V0_17_3 from "./versions/V0_17_3"
import V0_17_4 from "./versions/V0_17_4"
import V0_18_0 from "./versions/V0_18_0"
import V0_19_0 from "./versions/V0_19_0"
import V0_19_1 from "./versions/V0_19_1"
import V0_20_0 from "./versions/V0_20_0"

import V0_20_1 from "./versions/V0_20_1"
import V0_20_2 from "./versions/V0_20_2"

import V0_21_0 from "./versions/V0_21_0"

import V0_21_1 from "./versions/V0_21_1"

import V0_21_2 from "./versions/V0_21_2"

import V0_21_3 from "./versions/V0_21_3"

import V0_22_0 from "./versions/V0_22_0"

import V0_23_0 from "./versions/V0_23_0"

import V0_24_0 from "./versions/V0_24_0"

import V0_25_0 from "./versions/V0_25_0"

import V0_26_0 from "./versions/V0_26_0"

import V0_27_0 from "./versions/V0_27_0"

import V0_28_0 from "./versions/V0_28_0"

import V0_29_0 from "./versions/V0_29_0"

import V0_30_0 from "./versions/V0_30_0"

import V0_30_1 from "./versions/V0_30_1"

import V0_30_2 from "./versions/V0_30_2"

import V0_31_0 from "./versions/V0_31_0"

import V0_31_1 from "./versions/V0_31_1"

import V0_31_2 from "./versions/V0_31_2"

import V0_31_3 from "./versions/V0_31_3"

import V0_32_0 from "./versions/V0_32_0"

import V0_33_0 from "./versions/V0_33_0"

import V0_33_1 from "./versions/V0_33_1"

import V0_33_2 from "./versions/V0_33_2"

import V0_33_3 from "./versions/V0_33_3"

import V0_34_0 from "./versions/V0_34_0"
import V0_35_0 from "./versions/V0_35_0"

import V0_36_0 from "./versions/V0_36_0"
import V0_37_0 from "./versions/V0_37_0"
import V0_38_0 from "./versions/V0_38_0"
import V0_39_0 from "./versions/V0_39_0"
import V0_40_0 from "./versions/V0_40_0"
import V0_41_0 from "./versions/V0_41_0"

// Add imports for future versions here

// Map versions to their components
const versionComponents: Record<string, ReleaseNotesComponent> = {
  "0.11.54": V0_11_54,
  "0.11.55": V0_11_55,
  "0.11.56": V0_11_56,
  "0.11.57": V0_11_57,
  "0.11.58": V0_11_58,
  "0.11.60": V0_11_60,
  "0.11.61": V0_11_61,
  "0.11.62": V0_11_62,
  "0.11.63": V0_11_63,
  "0.11.64": V0_11_64,
  "0.11.65": V0_11_65,
  "0.11.66": V0_11_66,
  "0.12.0": V0_12_0,
  "0.12.1": V0_12_1,
  "0.13.0": V0_13_0,
  "0.13.1": V0_13_1,
  "0.14.0": V0_14_0,
  "0.14.1": V0_14_1,
  "0.14.2": V0_14_2,
  "0.14.3": V0_14_3,
  "0.14.4": V0_14_4,
  "0.14.5": V0_14_5,
  "0.14.6": V0_14_6,
  "0.15.0": V0_15_0,
  "0.15.1": V0_15_1,
  "0.15.2": V0_15_2,
  "0.15.3": V0_15_3,
  "0.15.4": V0_15_4,
  "0.15.5": V0_15_5,
  "0.15.6": V0_15_6,
  "0.15.7": V0_15_7,
  "0.16.0": V0_16_0,
  "0.16.1": V0_16_1,
  "0.16.2": V0_16_2,
  "0.16.3": V0_16_3,
  "0.17.0": V0_17_0,
  "0.17.1": V0_17_1,
  "0.17.2": V0_17_2,
  "0.17.3": V0_17_3,
  "0.17.4": V0_17_4,
  "0.18.0": V0_18_0,
  "0.19.0": V0_19_0,
  "0.19.1": V0_19_1,
  "0.20.0": V0_20_0,
  "0.20.1": V0_20_1,
  "0.20.2": V0_20_2,
  "0.21.0": V0_21_0,
  "0.21.1": V0_21_1,
  "0.21.2": V0_21_2,
  "0.21.3": V0_21_3,
  "0.22.0": V0_22_0,
  "0.23.0": V0_23_0,
  "0.24.0": V0_24_0,
  "0.25.0": V0_25_0,
  "0.26.0": V0_26_0,
  "0.27.0": V0_27_0,
  "0.28.0": V0_28_0,
  "0.29.0": V0_29_0,
  "0.30.0": V0_30_0,
  "0.30.1": V0_30_1,
  "0.30.2": V0_30_2,
  "0.31.0": V0_31_0,
  "0.31.1": V0_31_1,
  "0.31.2": V0_31_2,
  "0.31.3": V0_31_3,
  "0.32.0": V0_32_0,
  "0.33.0": V0_33_0,
  "0.33.1": V0_33_1,
  "0.33.2": V0_33_2,
  "0.33.3": V0_33_3,
  "0.34.0": V0_34_0,
  "0.35.0": V0_35_0,
  "0.36.0": V0_36_0,
  "0.37.0": V0_37_0,
  "0.38.0": V0_38_0,
  "0.39.0": V0_39_0,
  "0.40.0": V0_40_0,
  "0.41.0": V0_41_0,
  // Add future versions here
}

interface WhatsNewProps {
  version?: string
}

const releaseAnchorPrefix = (version: string) =>
  `release-${version.replace(/[^a-z0-9]+/gi, "-")}`

const countFeaturesByType = (sections: Section[], type: FeatureType) =>
  sections.reduce(
    (count, section) =>
      count +
      section.features.filter((feature) => feature.type === type).length,
    0
  )

const WhatsNew = (rawProps: WhatsNewProps) => {
  const props = mergeProps({ version: appVersion }, rawProps)

  // Find the component for the current version (reactive getter)
  const VersionComponent = () => versionComponents[props.version]
  const releaseSections = () => VersionComponent()?.releaseSections ?? []
  const releaseUpdateCount = () =>
    releaseSections().reduce(
      (count, section) => count + section.features.length,
      0
    )
  const releaseSectionCount = () => releaseSections().length
  const releaseLeadTitle = () =>
    releaseSections()[0]?.title ?? "Product updates"
  const newCount = () => countFeaturesByType(releaseSections(), "new")
  const improvedCount = () => countFeaturesByType(releaseSections(), "improved")
  const fixedCount = () => countFeaturesByType(releaseSections(), "fixed")
  const anchorPrefix = () => releaseAnchorPrefix(props.version)
  const scrollToSection = (section: Section) => {
    const sectionEl = document.getElementById(
      releaseSectionId(section.title, anchorPrefix())
    )
    sectionEl?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    })
  }

  return (
    <Modal
      id={ModalId.whatsNew}
      title={`What's new in v${props.version}`}
      fullScreen={false}
      fixedCentered
      notResizable
      initialSize={{ width: 1040, height: 760 }}
      useGradientTitle={false}
      modalClass="whats-new-modal"
      backdropClass="whats-new-backdrop"
    >
      <div class="whats-new-content">
        <aside class="whats-new-release-summary" aria-label="Release summary">
          <div class="whats-new-summary-copy">
            <div class="whats-new-kicker">Patch notes</div>
            <h3>Ditto v{props.version}</h3>
            <p>Recent product changes, grouped by the surfaces they affect.</p>
          </div>

          <Show when={releaseUpdateCount() > 0}>
            <dl class="whats-new-release-stats" aria-label="Release totals">
              <div>
                <dt>Updates</dt>
                <dd>{releaseUpdateCount()}</dd>
              </div>
              <div>
                <dt>Sections</dt>
                <dd>{releaseSectionCount()}</dd>
              </div>
            </dl>
          </Show>

          <Show when={releaseSections().length > 0}>
            <nav class="whats-new-section-nav" aria-label="Release sections">
              <For each={releaseSections()}>
                {(section) => (
                  <button
                    type="button"
                    class="whats-new-section-link"
                    onClick={() => scrollToSection(section)}
                  >
                    <span>{section.title}</span>
                    <small>{featureCountLabel(section.features.length)}</small>
                  </button>
                )}
              </For>
            </nav>
          </Show>
        </aside>
        <section
          class="whats-new-release-reader"
          aria-label={`Release notes for Ditto v${props.version}`}
        >
          <div class="whats-new-reader-header">
            <div>
              <p>{featureCountLabel(releaseUpdateCount())}</p>
              <h3>{releaseLeadTitle()}</h3>
            </div>
            <Show when={releaseUpdateCount() > 0}>
              <div class="whats-new-type-counts" aria-label="Update types">
                <Show when={newCount() > 0}>
                  <span class="feature-new">New {newCount()}</span>
                </Show>
                <Show when={improvedCount() > 0}>
                  <span class="feature-improved">
                    Improved {improvedCount()}
                  </span>
                </Show>
                <Show when={fixedCount() > 0}>
                  <span class="feature-fixed">Fixed {fixedCount()}</span>
                </Show>
              </div>
            </Show>
          </div>
          <Show
            when={VersionComponent()}
            fallback={
              <div class="whats-new-generic">
                <p>Welcome to Ditto version {props.version}!</p>
                <p>Check back later for detailed release notes.</p>
              </div>
            }
          >
            {(Component) => {
              const Comp = Component()
              return <Comp />
            }}
          </Show>
        </section>
      </div>
    </Modal>
  )
}

export default WhatsNew
