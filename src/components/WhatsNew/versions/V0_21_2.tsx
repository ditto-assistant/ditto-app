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
      {
        type: "fixed",
        title: "Feedback Persists Across Reloads",
        description:
          "Your thumbs up/down feedback now loads when you revisit a conversation. Feedback is fetched lazily as messages scroll into view to keep things fast.",
      },
      {
        type: "improved",
        title: "Keyboard Shortcut for Feedback Comments",
        description:
          "Use Cmd+Enter (Mac) or Ctrl+Enter (Windows) to quickly submit feedback comments.",
      },
      {
        type: "fixed",
        title: "Stable Chat Scrolling",
        description:
          "Expanding sidebar sections or adjusting the memory slider no longer causes your chat to jump or flicker.",
      },
    ],
  },
  {
    title: "Highlights from 0.21",
    features: [
      {
        type: "fixed",
        title: "Concurrent Image Generation",
        description:
          "Fixed an issue where generating multiple images at once would cause only the last image to stream correctly. All images now stream independently and display properly side by side.",
      },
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

const V0_21_2 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_21_2
