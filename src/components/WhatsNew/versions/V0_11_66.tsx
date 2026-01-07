import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Profile Image Loading",
        description:
          "Fixed an issue where user profile images would sometimes fail to load.",
      },
    ],
  },
]

const V0_11_66 = () => (
  <div>
    <For each={sections}>
      {(section) => <VersionSection {...section} />}
    </For>
  </div>
)

export default V0_11_66
