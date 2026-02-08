import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Smoother Tab Switching",
        description:
          "Switching between sidebar tabs no longer causes the entire page to flash. The Chats and Subjects tabs now load gracefully without disrupting your conversation.",
      },
      {
        type: "improved",
        title: "Consistent Loading Spinners",
        description:
          "All sidebar tabs — Subjects, Graph, Chats, and Personality — now use the same loading spinner for a more polished experience.",
      },
    ],
  },
]

const V0_21_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_21_2
