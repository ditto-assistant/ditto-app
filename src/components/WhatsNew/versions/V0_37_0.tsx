import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Ditto Code",
    features: [
      {
        type: "new",
        title: "Coding Agent",
        description:
          "Ask Ditto to build full-stack web apps. A cloud-based coding agent writes the code, deploys it live, and hands you a working URL.",
      },
      {
        type: "new",
        title: "Publish & Unpublish Apps",
        description:
          "Publish changes to your deployed app with one click, or take it offline without deleting the project. A Live badge shows deployment status.",
      },
      {
        type: "new",
        title: "Project File Editing",
        description:
          "Edit project files in-app and use the AI assistant to dispatch coding tasks directly from the file viewer.",
      },
    ],
  },
  {
    title: "Agent Tasks",
    features: [
      {
        type: "new",
        title: "Live Agent Activity Feed",
        description:
          "Watch the coding agent work in real-time with a streaming event log showing terminal commands, file edits, and status updates.",
      },
      {
        type: "new",
        title: "Projects View",
        description:
          "See all your coding projects in one place with deploy status, file counts, and quick actions from a three-dot menu.",
      },
      {
        type: "new",
        title: "Auto-select Running Tasks",
        description:
          "When a new task starts, the Agent Tasks panel automatically opens and selects it so you can follow along.",
      },
    ],
  },
  {
    title: "Improvements",
    features: [
      {
        type: "improved",
        title: "Widescreen File Browser",
        description:
          "Files open in the center pane with preview on the right, matching the familiar desktop layout. Agent Tasks opens contextually based on what you're viewing.",
      },
      {
        type: "improved",
        title: "Scroll Stability",
        description:
          "Chat scroll position is preserved when the sidebar opens, resizes, or when switching between agent tasks.",
      },
      {
        type: "improved",
        title: "Autosave on Navigation",
        description:
          "File edits are automatically saved when navigating back to the file browser, so you never lose work.",
      },
    ],
  },
  {
    title: "Previous Highlights",
    features: [
      {
        type: "improved",
        title: "Bring Your Own OpenRouter Key",
        description:
          "Connect your own OpenRouter API key from Account settings for direct model access with expanded catalog browsing.",
      },
      {
        type: "improved",
        title: "Conversational File Editor",
        description:
          "Chat with Ditto about any file and get structured edits with Apply/Discard review, real-time tool indicators, and response notifications.",
      },
    ],
  },
]

const V0_37_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_37_0
