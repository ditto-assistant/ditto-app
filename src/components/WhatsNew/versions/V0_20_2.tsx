import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New in 0.20.2",
    features: [
      {
        type: "improved",
        title: "Better App Insights",
        description:
          "We've added privacy-respecting analytics to help us understand how you use HeyDitto — so we can make it even better for you.",
      },
      {
        type: "improved",
        title: "Under the Hood Improvements",
        description:
          "Continued code modernization and TypeScript migration for a more stable and maintainable app.",
      },
    ],
  },
  {
    title: "Highlights from 0.20",
    features: [
      {
        type: "new",
        title: "Smart Subject Search",
        description:
          "Ditto searches through your conversation topics to find what you've talked about before, pulling up the most relevant memories.",
      },
      {
        type: "new",
        title: "Smooth Streaming & Stop Button",
        description:
          "Conversations scroll beautifully while Ditto responds, and you can tap the stop button to halt a response anytime.",
      },
      {
        type: "new",
        title: "Instant Messages & Parallel Uploads",
        description:
          "Your messages appear immediately, and multiple files upload at the same time for a much faster experience.",
      },
      {
        type: "new",
        title: "Personality Assessment",
        description:
          "Discover your personality type with an interactive assessment and beautifully designed results card.",
      },
      {
        type: "improved",
        title: "Faster App & Better iOS",
        description:
          "Significantly faster startup with smart lazy loading, plus major improvements to keyboard handling and scrolling on iOS.",
      },
    ],
  },
]

const V0_20_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_20_2
