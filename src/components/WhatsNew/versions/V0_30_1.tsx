import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Smarter Agent Sorting",
        description:
          "Agents are now sorted by most recent activity instead of creation date — your busiest agents bubble to the top",
      },
      {
        type: "improved",
        title: "Offline-Friendly Agents",
        description:
          "Agents now show cached data immediately while refreshing in the background, so they appear even when the backend is cold-starting",
      },
    ],
  },
]

const V0_30_1 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_30_1
