import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Concurrent Image Generation",
        description:
          "Fixed an issue where generating multiple images at once would cause only the last image to stream correctly. All images now stream independently and display properly side by side.",
      },
    ],
  },
  {
    title: "Highlights from 0.21",
    features: [
      {
        type: "new",
        title: "Learned Retrieval Weights",
        description:
          "Ditto uses a trained neural network to intelligently decide which memories matter most for each message, dynamically balancing relevance, recency, and frequency.",
      },
      {
        type: "new",
        title: "Composite Memory Scores",
        description:
          "See exactly why Ditto chose each memory with color-coded score breakdowns showing match relevance, recency, and frequency.",
      },
      {
        type: "improved",
        title: "Memory for Everyone",
        description:
          "Long-term memory is now free for all users — no subscription required.",
      },
    ],
  },
]

const V0_21_1 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_21_1
