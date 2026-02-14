import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "improved",
        title: "Official AI Provider Icons",
        description:
          "Every AI provider and model now displays its official brand icon. Gemini, Grok, Kimi, Mistral, and Moonshot all have their real logos instead of generic placeholders.",
      },
      {
        type: "fixed",
        title: "Model Card Icon Sizing",
        description:
          "Provider icons on model cards are now properly sized to fill the card artwork area instead of appearing tiny.",
      },
      {
        type: "improved",
        title: "Instant Dark Mode Icons",
        description:
          "AI provider icons now adapt to dark and light mode instantly — no more flickering or delayed color changes when switching themes.",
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

const V0_21_3 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_21_3
