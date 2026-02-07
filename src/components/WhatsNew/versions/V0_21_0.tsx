import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Learned Retrieval Weights",
        description:
          "Ditto now uses a trained neural network to intelligently decide which memories matter most for each message. Instead of relying on keyword matching alone, it dynamically balances three signals — how relevant a memory is, how recent it is, and how often the topic comes up — to surface the best context every time.",
      },
      {
        type: "new",
        title: "Composite Memory Scores",
        description:
          "You can now see exactly why Ditto chose each memory. Seed memories in conversations display color-coded score breakdowns showing match relevance, recency, and frequency — giving you full transparency into how Ditto thinks.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Memory for Everyone",
        description:
          "Long-term memory is now free for all users — no subscription required. Everyone gets the same high-quality, automatically optimized memory retrieval.",
      },
      {
        type: "improved",
        title: "Simplified Memory Settings",
        description:
          "Memory configuration is now streamlined. Long-term memory is automatically optimized behind the scenes, so you can focus on your conversations instead of tweaking knobs. Short-term memory remains adjustable for those who want control.",
      },
      {
        type: "improved",
        title: "Better Mobile Layouts",
        description:
          "Personality assessments and seed memory displays have been redesigned for smaller screens. Score bars wrap gracefully and text no longer overflows on mobile devices.",
      },
    ],
  },
]

const V0_21_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_21_0
