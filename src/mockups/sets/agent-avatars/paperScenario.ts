import { createSignal } from "solid-js"
import type { V2IconName } from "@/components/v2/V2Brand"
import { createTimeline } from "../../timeline"

export const workStates = [
  {
    id: "idle",
    label: "Ready",
    note: "Here when you need me.",
    icon: "chat",
    at: 0,
  },
  {
    id: "listening",
    label: "Listening",
    note: "Taking in what you need.",
    icon: "audio",
    at: 1400,
  },
  {
    id: "thinking",
    label: "Thinking",
    note: "Finding a useful way through.",
    icon: "graph",
    at: 3400,
  },
  {
    id: "memory",
    label: "Searching memory",
    note: "Looking for the context we already share.",
    icon: "search",
    at: 6000,
  },
  {
    id: "browse",
    label: "Browsing the web",
    note: "Checking a source in the browser.",
    icon: "external",
    at: 8500,
  },
  {
    id: "read",
    label: "Reading a file",
    note: "Working through the useful parts.",
    icon: "file-doc",
    at: 11000,
  },
  {
    id: "code",
    label: "Running code",
    note: "Trying a small calculation.",
    icon: "code-mode",
    at: 13500,
  },
  {
    id: "calendar",
    label: "Checking a calendar",
    note: "Finding a time that fits.",
    icon: "calendar",
    at: 16000,
  },
  {
    id: "orchestrate",
    label: "Coordinating agents",
    note: "Giving each agent a part to play.",
    icon: "workflow",
    at: 18500,
  },
  {
    id: "write",
    label: "Writing a note",
    note: "Working it out with pen and paper.",
    icon: "edit",
    at: 21800,
  },
  {
    id: "typing",
    label: "Writing a reply",
    note: "Putting the answer into words.",
    icon: "keyboard",
    at: 24800,
  },
  {
    id: "approval",
    label: "Needs your approval",
    note: "The message is drafted. You decide whether it goes.",
    icon: "lock",
    at: 27800,
  },
  {
    id: "slack-sending",
    label: "Sending to Slack",
    note: "Passing the message to Slack.",
    icon: "forward",
    at: 30500,
  },
  {
    id: "slack-waiting",
    label: "Waiting for Slack",
    note: "The request is out. Waiting for a receipt.",
    icon: "clock",
    at: 33000,
  },
  {
    id: "slack-sent",
    label: "Slack confirmed",
    note: "The service has confirmed delivery.",
    icon: "check",
    at: 35500,
  },
  {
    id: "telegram-sending",
    label: "Sending to Telegram",
    note: "Passing the message to Telegram.",
    icon: "forward",
    at: 38000,
  },
  {
    id: "telegram-waiting",
    label: "Waiting for Telegram",
    note: "The request is out. Waiting for a receipt.",
    icon: "clock",
    at: 40500,
  },
  {
    id: "telegram-sent",
    label: "Telegram confirmed",
    note: "The service has confirmed delivery.",
    icon: "check",
    at: 43000,
  },
  {
    id: "retry",
    label: "A tool needs attention",
    note: "No confirmation yet. Check before retrying.",
    icon: "info",
    at: 45500,
  },
  {
    id: "done",
    label: "All done",
    note: "Back to you.",
    icon: "check",
    at: 48500,
  },
] as const satisfies ReadonlyArray<{
  id: string
  label: string
  note: string
  icon: V2IconName
  at: number
}>

export type WorkState = (typeof workStates)[number]["id"]
export const stateInfo = (id: WorkState) =>
  workStates.find((entry) => entry.id === id) ?? workStates[0]

export function createPaperScenario() {
  const [activity, setActivity] = createSignal<WorkState>("idle")
  const timeline = createTimeline({
    reset: () => setActivity("idle"),
    steps: workStates.map((entry) => ({
      at: entry.at,
      run: () => setActivity(entry.id),
    })),
    tail: 2200,
  })
  return { activity, timeline }
}
