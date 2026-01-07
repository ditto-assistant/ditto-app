import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Send Message",
        description: "Fixed sending messages to Ditto!",
      },
    ],
  },
]

const V0_11_62 = () => (
  <div>
    <For each={sections}>
      {(section) => <VersionSection {...section} />}
    </For>
  </div>
)

export default V0_11_62
