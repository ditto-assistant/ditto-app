import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Ditto Code — Live Agent Controls",
    features: [
      {
        type: "new",
        title: "Steer a running agent",
        description:
          "Send the agent a new instruction while it's working — it picks up your message on its next step and adjusts course, no restart needed.",
      },
      {
        type: "new",
        title: "Ask questions mid-run",
        description:
          "Ask the running agent a question and get its answer inline in a dedicated Q&A panel, without derailing the task.",
      },
      {
        type: "new",
        title: "Pause & Resume",
        description:
          "Pause a running agent to stop it acting, then resume when you're ready. Handy for taking a closer look before it continues.",
      },
      {
        type: "new",
        title: "Time remaining",
        description:
          "A live countdown shows how much run time is left, so you always know where a job stands.",
      },
    ],
  },
  {
    title: "Redesigned Task View",
    features: [
      {
        type: "improved",
        title: "Chat-style activity feed",
        description:
          "Watch the agent work in a live, chat-like feed with a sticky message bar for steering and asking. Your messages appear right alongside the agent's actions.",
      },
      {
        type: "improved",
        title: "Faster agent startup",
        description:
          "Ditto Code jobs now start noticeably faster thanks to a kept-warm runner pool that skips the cold-start image pull.",
      },
    ],
  },
]

const V0_40_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_40_0
