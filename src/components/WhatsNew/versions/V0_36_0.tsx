import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "New Features",
    features: [
      {
        type: "new",
        title: "Bring Your Own OpenRouter Key",
        description:
          "Connect your OpenRouter key from Account settings to use your own model access directly in Ditto.",
      },
      {
        type: "new",
        title: "Expanded Model Picker",
        description:
          "Browse a wider OpenRouter catalog, search by model family, and switch models with clearer details about what each option supports.",
      },
    ],
  },
  {
    title: "Major Improvements",
    features: [
      {
        type: "improved",
        title: "Smarter Model Filters",
        description:
          "The model picker is easier to scan on desktop and mobile, with recent choices, Ditto picks, favorites, and list or card views.",
      },
      {
        type: "improved",
        title: "Clearer Model Privacy Signals",
        description:
          "Ditto now warns when a selected model may use prompts for provider training, so you can choose the right model for each chat.",
      },
    ],
  },
  {
    title: "Bug Fixes & Polish",
    features: [
      {
        type: "fixed",
        title: "Cleaner Settings",
        description:
          "API keys now live with Account settings, billing-only surfaces are quieter when you use your own key, and settings close behavior is more reliable.",
      },
      {
        type: "improved",
        title: "File Editing Polish",
        description:
          "Markdown editing feels cleaner, including better spacing in the viewer, horizontal rule rendering, and a faster way to copy published file links.",
      },
    ],
  },
]

const V0_36_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_36_0
