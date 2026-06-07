import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Memory Hub",
    features: [
      {
        type: "new",
        title: "Memories Tab",
        description:
          "A new top-level Memories surface with interactive subtabs — browse your knowledge graph visually, explore subjects, and review AI-generated insight reports.",
      },
      {
        type: "new",
        title: "Knowledge Graph Map",
        description:
          "Interactive Sigma.js visualization of your subject knowledge graph. Pan, zoom, hover, and click to explore topic clusters, connections, and semantic relationships.",
      },
      {
        type: "new",
        title: "Memory Insights",
        description:
          "On-demand AI-generated insight reports that surface themes, cross-source bridges, and patterns across your memories — with daily rate-limited generation.",
      },
    ],
  },
  {
    title: "Agent Tasks",
    features: [
      {
        type: "new",
        title: "Workflow Orchestration",
        description:
          "Multi-agent workflows with planning, approval, and parallel execution. See subtask breakdowns, cost estimates, and live progress in the Agent Tasks panel.",
      },
      {
        type: "new",
        title: "New Agent Task Modal",
        description:
          "Launch coding agents directly from the Agent Tasks panel — single tasks or multi-agent workflows with templates, repo pickers, and billing controls.",
      },
      {
        type: "new",
        title: "Approval Cards in Chat",
        description:
          "Agent jobs and workflows now show inline approval cards in chat. Review the task, see cost estimates, and approve with a single click before execution begins.",
      },
      {
        type: "improved",
        title: "Job Durability & Retry",
        description:
          "Agent jobs now auto-recover from runner crashes with durable heartbeat monitoring and automatic retries. See attempt counts and reconciler events in the job timeline.",
      },
    ],
  },
  {
    title: "Live Mode",
    features: [
      {
        type: "new",
        title: "Video Calling",
        description:
          "FaceTime Ditto — toggle your camera during a live voice session and Ditto can see you. Frames are sent efficiently at 1fps. Switch between front and back cameras.",
      },
    ],
  },
  {
    title: "Platform",
    features: [
      {
        type: "new",
        title: "Android Safety Handling",
        description:
          "Graceful handling of content moderation blocks on Android with clear user-facing messages and automatic recovery.",
      },
      {
        type: "improved",
        title: "Live App Project Viewer",
        description:
          "Deployed Cloud Run apps now always render in an iframe instead of showing HTML source. The Live button is a status indicator with republish/unpublish in a dropdown menu.",
      },
      {
        type: "improved",
        title: "Project ZIP Export",
        description:
          "Download any code or app project as a ZIP file with proper filename unwrapping, path sanitization, and CRLF handling.",
      },
    ],
  },
]

const V0_39_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_39_0
