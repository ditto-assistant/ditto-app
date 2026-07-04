import { For } from "solid-js"
import { Section, VersionSection } from "./VersionTemplate"

const sections: Section[] = [
  {
    title: "Bring Your Own Model Keys",
    features: [
      {
        type: "new",
        title: "More provider keys",
        description:
          "Add GM, OpenAI, Anthropic, and Chutes keys in Usage settings. Ditto uses your enabled key for matching BYOK models while keeping OpenRouter available by default.",
      },
      {
        type: "new",
        title: "Provider-aware model lists",
        description:
          "Settings now shows model catalogs by provider, so the models you can pick line up with the keys you have enabled.",
      },
      {
        type: "improved",
        title: "Faster model browsing",
        description:
          "Model lists now load more responsively, with cached provider catalogs and clearer fallback behavior when a provider is slow.",
      },
    ],
  },
  {
    title: "Smarter Model Picking",
    features: [
      {
        type: "improved",
        title: "Cleaner quick switcher",
        description:
          "The model picker now groups models by provider, trims noisy prefixes, and searches across loaded catalogs more reliably.",
      },
      {
        type: "improved",
        title: "Ditto Code model support",
        description:
          "Ditto Code can use tool-capable models from the new provider catalogs, not just OpenRouter models.",
      },
      {
        type: "fixed",
        title: "Compatibility guardrails",
        description:
          "Models that do not support files or images now disable those inputs, and TEE models skip unsupported multimedia context instead of failing mid-chat.",
      },
    ],
  },
  {
    title: "Provider Reliability",
    features: [
      {
        type: "fixed",
        title: "Native provider routing",
        description:
          "Chat sends now route through the selected provider key instead of falling back to OpenRouter-only assumptions.",
      },
      {
        type: "fixed",
        title: "Better provider pricing",
        description:
          "Native provider model prices now display with the right units, including Chutes prices from the live catalog.",
      },
      {
        type: "fixed",
        title: "Claude thinking updates",
        description:
          "Newer Claude models use the right thinking settings so supported Anthropic models can stream successfully.",
      },
    ],
  },
]

const V0_42_0 = () => (
  <div>
    <For each={sections}>{(section) => <VersionSection {...section} />}</For>
  </div>
)

export default V0_42_0
