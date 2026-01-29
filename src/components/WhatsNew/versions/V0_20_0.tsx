import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Smart Subject Search",
        description:
          "Ditto can now search through your conversation topics to find exactly what you've talked about before. Ask about a past topic and Ditto will dig into the right subject area to pull up the most relevant memories — giving you answers grounded in your actual history.",
      },
      {
        type: "new",
        title: "Smooth Streaming Scroll",
        description:
          "Conversations now scroll beautifully while Ditto responds. Your message stays pinned at the top so you get maximum space to read the incoming response — just like ChatGPT.",
      },
      {
        type: "new",
        title: "Stop Responses Anytime",
        description:
          "Changed your mind? Tap the new stop button to halt Ditto's response mid-stream. No more waiting for an answer you don't need.",
      },
      {
        type: "new",
        title: "Instant Messages",
        description:
          "Your messages now appear in the conversation immediately — no more waiting for the server to confirm before you see what you typed.",
      },
      {
        type: "new",
        title: "Parallel File Uploads",
        description:
          "Attach multiple files and they'll all upload at the same time. Sharing photos, documents, and audio is now significantly faster.",
      },
      {
        type: "new",
        title: "Quick Model Switcher",
        description:
          "Redesigned model selector makes it easy to switch between AI models on the fly. Find the right model faster with an improved browsing experience.",
      },
      {
        type: "new",
        title: "Personality Assessment",
        description:
          "Discover your personality type with an interactive assessment! Get a beautifully designed results card you can explore and revisit anytime.",
      },
      {
        type: "new",
        title: "Collapsible Desktop Sidebar",
        description:
          "Toggle the sidebar on desktop to give yourself more room for conversations, or expand it to browse your memory network alongside your chat.",
      },
      {
        type: "new",
        title: "Kimi K2.5 Model",
        description:
          "Moonshot AI's Kimi K2.5 is now available — a powerful multimodal model with state-of-the-art visual coding and agentic capabilities. Great for complex reasoning and tool-calling tasks.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Much Faster App Startup",
        description:
          "HeyDitto now loads significantly faster thanks to code splitting and smart lazy loading. Pages and modals load only when you need them.",
      },
      {
        type: "improved",
        title: "Better iOS Experience",
        description:
          "Major improvements to keyboard handling, scrolling, and light mode on iOS. The app now feels truly native on iPhone and iPad.",
      },
      {
        type: "improved",
        title: "Accessibility Upgrades",
        description:
          "Improved screen reader support, keyboard navigation, and proper focus indicators throughout the app. HeyDitto is now easier to use for everyone.",
      },
      {
        type: "improved",
        title: "Polished Loading States",
        description:
          "Beautiful skeleton screens appear while content loads, so you always know something is happening. No more blank screens or jarring pop-ins.",
      },
      {
        type: "improved",
        title: "Enhanced Compose Modal",
        description:
          "The compose modal has been refined with better controls and a smoother writing experience for longer messages.",
      },
      {
        type: "improved",
        title: "Camera Switching",
        description:
          "Easily switch between front and rear cameras when capturing images to attach to your messages.",
      },
    ],
  },
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Reliable Stream Recovery",
        description:
          "If your connection drops mid-response, Ditto now picks up right where it left off. No more lost or duplicated messages.",
      },
      {
        type: "fixed",
        title: "Scroll Position Preserved",
        description:
          "Loading older messages no longer jumps you to a random position. Your scroll position stays exactly where you left it.",
      },
      {
        type: "fixed",
        title: "Markdown Rendering",
        description:
          "Code blocks, lists, and formatted text now render correctly in all cases. No more broken formatting in complex responses.",
      },
      {
        type: "fixed",
        title: "Memory Viewer",
        description:
          "Fixed issues with the memory viewer that could cause it to display incorrectly or fail to load.",
      },
      {
        type: "fixed",
        title: "Pinch-to-Zoom in Image Viewer",
        description:
          "Fixed pinch zoom so it zooms toward the center of your fingers instead of jumping around. The gesture is now smooth and responsive.",
      },
    ],
  },
]

const V0_20_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_20_0
