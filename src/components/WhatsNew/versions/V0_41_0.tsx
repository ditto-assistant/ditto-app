import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Share Your Knowledge Graph",
    features: [
      {
        type: "new",
        title: "Choose who can see your graph",
        description:
          "A clear Private / Specific friends / Public selector now lives on the Graphs settings tab. Pick a mode and it saves instantly — no extra steps.",
      },
      {
        type: "new",
        title: "Share with specific friends",
        description:
          "Grant individual friends access to your graph and revoke it anytime. Going Private now truly clears those shares, so private means private.",
      },
      {
        type: "new",
        title: '"Shared with you" inbox',
        description:
          "Graphs a friend shares with you now show up in a new inbox. Subscribe to fold a graph into your memory search, or dismiss the invitation.",
      },
    ],
  },
  {
    title: "Connect Apps to Ditto",
    features: [
      {
        type: "new",
        title: "Approve apps with a consent screen",
        description:
          "When an app asks to connect, a new consent screen shows exactly what it's requesting so you can approve only the access you're comfortable with. Sensitive scopes are flagged and never pre-checked.",
      },
      {
        type: "new",
        title: "Let your apps share data with each other",
        description:
          "A new Apps setting lets you give one of your approved apps read access to another's data, and revoke it whenever you like.",
      },
      {
        type: "new",
        title: "Invite people to try your app",
        description:
          "If you build on Ditto, the Developer tab now lets you create a shareable tryout link with a one-tap accept screen, so testers can jump in with an isolated graph.",
      },
    ],
  },
  {
    title: "Manage Your Agents",
    features: [
      {
        type: "new",
        title: "Manage your agent accounts",
        description:
          "A new Agents settings area lets you see every agent account connected to you and stay in control: pause or resume an agent at any time, make it read-only, revoke it outright, and choose exactly which conversation threads it's allowed to read.",
      },
    ],
  },
]

const V0_41_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_41_0
