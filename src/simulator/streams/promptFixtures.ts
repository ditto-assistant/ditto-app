import { artifactEditPromptMarker } from "@/lib/artifactStructuredEdit"

const firstString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value
  }
  return ""
}

/**
 * Gen UI fixtures for the simulator.
 *
 * The simulator could not emit a gen_ui card at all, so every Gen UI surface —
 * the chat cards, the drawer, the Search panel — was unreachable in the one
 * environment that runs without a backend. That is why schema and routing
 * regressions kept reaching production before anyone could see them.
 *
 * Keyed off the prompt text so a person (or a harness) can ask for a specific
 * shape on demand rather than hoping the model produces one.
 */
const simulatorGenUICard = (
  uiId: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  kind: "gen_ui",
  version: "1",
  uiId,
  placement: "attention",
  presentation: "review",
  state: "approval",
  eyebrow: "SIMULATOR",
  title: "Review the launch checklist",
  summary: "Two items still need a decision before Thursday.",
  sections: [
    {
      type: "checklist",
      title: "Blocking",
      body: "",
      items: [
        {
          id: "copy",
          label: "Final copy review",
          value: "2 pages",
          description: "Marketing signed off on the hero, not the FAQ.",
          status: "ready",
        },
        {
          id: "perf",
          label: "Perf budget",
          value: "1.4s",
          description: "Above the 1s target on the 5k-line document.",
          status: "working",
        },
      ],
    },
  ],
  actions: [
    {
      id: "approve",
      label: "Approve",
      kind: "respond",
      response: "Approve the launch checklist.",
      style: "primary",
    },
    {
      id: "hold",
      label: "Hold",
      kind: "respond",
      response: "Hold the launch until perf is under budget.",
      style: "secondary",
    },
  ],
  inputs: [],
  ...overrides,
})

export const simulatorGenUIForPrompt = (
  inputText: string
): Record<string, unknown> | null => {
  const text = inputText.toLowerCase()
  // A `show_table` view whose cells exercise "Copy as Markdown" (FB-76):
  // a pipe, an empty cell, unicode and a right-aligned numeric column.
  if (text.includes("view table")) {
    return {
      kind: "view",
      version: 1,
      type: "table",
      title: "Shortlisted cafés",
      table: {
        columns: ["Café", "Notes", "Price"],
        rows: [
          ["Kissa 喫茶 ☕", "Pour-over | no Wi-Fi", "$4.50"],
          ["Café Zürich", "", "$3.20"],
          ["Tèa & Co", "Matcha, oat milk", "$5"],
        ],
      },
      words:
        "Café | Notes | Price\nKissa 喫茶 ☕ | Pour-over / no Wi-Fi | $4.50\nCafé Zürich |  | $3.20\nTèa & Co | Matcha, oat milk | $5",
    }
  }
  // Mirrors what the real model emits for "ask me about X": the choices are
  // an `options` SECTION, with no inputs and one action. This shape used to
  // render as dead rows with nothing to click.
  if (text.includes("hobbies") || text.includes("gen ui options")) {
    return simulatorGenUICard("sim-gen-ui-options", {
      presentation: "choice",
      eyebrow: "Getting to know Omar",
      title: "What hobbies do you enjoy in your free time?",
      summary: "",
      sections: [
        {
          type: "options",
          title: "Pick any that apply",
          body: "",
          items: [
            "Reading",
            "Music",
            "Sports or fitness",
            "Cooking",
            "Travel",
            "Gaming",
            "Arts and crafts",
            "Outdoors or nature",
          ].map((label) => ({
            id: label.toLowerCase().replace(/[^a-z]+/g, "-"),
            label,
            // The real card repeated the label here; the renderer must not
            // print the row twice because of it.
            value: label,
            description: "",
            status: "ready",
          })),
        },
      ],
      actions: [
        {
          id: "share-hobbies",
          label: "Share hobbies",
          kind: "respond",
          response: "Here are the hobbies I enjoy.",
          style: "primary",
        },
      ],
    })
  }
  if (text.includes("gen ui form") || text.includes("ask me")) {
    // Every control the card vocabulary has, in groups, because the failure
    // this fixture exists to catch is a form that renders as six textareas:
    // the structured kinds are only worth having if they are visible in the
    // one environment that runs without a backend.
    return simulatorGenUICard("sim-gen-ui-form", {
      presentation: "choice",
      title: "Tell me about the release",
      summary: "A few details and I will draft the notes.",
      inputs: [
        {
          id: "name",
          label: "Release name",
          kind: "text",
          placeholder: "Q3 launch",
          help: "Shown at the top of the notes",
          required: true,
          value: "",
          options: [],
          group: "Release",
          allowOther: false,
        },
        {
          id: "scope",
          label: "Scope",
          kind: "radio",
          placeholder: "",
          help: "",
          required: true,
          value: "",
          options: [
            { value: "patch", label: "Patch", description: "Fixes only" },
            { value: "minor", label: "Minor", description: "New features" },
            { value: "major", label: "Major", description: "Breaking changes" },
          ],
          group: "Release",
          allowOther: false,
        },
        {
          id: "owner",
          label: "Release owner",
          kind: "combobox",
          placeholder: "Search the team",
          help: "",
          required: false,
          value: "",
          options: [
            "Alex Chen",
            "Bailey Ruiz",
            "Casey Okafor",
            "Devin Park",
            "Emery Nakamura",
            "Frankie Osei",
            "Gray Lindqvist",
            "Harper Diallo",
            "Indra Whitfield",
          ].map((label) => ({
            value: label.toLowerCase().replace(/[^a-z]+/g, "-"),
            label,
            description: "",
          })),
          group: "Release",
          allowOther: true,
        },
        {
          id: "ship_date",
          label: "Target date",
          kind: "date",
          placeholder: "",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Timing",
          allowOther: false,
        },
        {
          id: "rollout_days",
          label: "Rollout window (days)",
          kind: "number",
          placeholder: "3",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Timing",
          allowOther: false,
          min: 1,
          max: 30,
        },
        {
          id: "surfaces",
          label: "Surfaces affected",
          kind: "multiselect",
          placeholder: "",
          help: "Pick every one that changes",
          required: false,
          value: "",
          options: [
            { value: "web", label: "Web", description: "" },
            { value: "ios", label: "iOS", description: "" },
            { value: "android", label: "Android", description: "" },
            { value: "api", label: "API", description: "" },
          ],
          group: "Scope of change",
          allowOther: true,
        },
        {
          id: "needs_migration",
          label: "Needs a migration",
          kind: "boolean",
          placeholder: "",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Scope of change",
          allowOther: false,
        },
        {
          id: "notes",
          label: "Anything else to call out",
          kind: "textarea",
          placeholder: "Optional",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "",
          allowOther: false,
        },
      ],
    })
  }
  if (text.includes("gen ui done") || text.includes("resolved card")) {
    return simulatorGenUICard("sim-gen-ui-done", {
      state: "complete",
      title: "Launch checklist approved",
      summary: "Nothing left to decide here.",
      actions: [],
      inputs: [],
    })
  }
  if (text.includes("gen ui info")) {
    return simulatorGenUICard("sim-gen-ui-info", {
      presentation: "status",
      state: "working",
      title: "Indexing your workspace",
      summary: "No decision needed; this is progress only.",
      actions: [],
      inputs: [],
    })
  }
  if (text.includes("gen ui") || text.includes("card")) {
    return simulatorGenUICard("sim-gen-ui-card")
  }
  return null
}

export const simulatorArtifactEditPlan = (inputText: string) => {
  if (!inputText.includes(artifactEditPromptMarker)) return null
  const artifactId = firstString(
    /"artifactId"\s*:\s*"([^"]+)"/.exec(inputText)?.[1]
  )
  const agentId = firstString(/"agentId"\s*:\s*"([^"]+)"/.exec(inputText)?.[1])
  const baseRevision = Number(
    /"baseRevision"\s*:\s*(\d+)/.exec(inputText)?.[1] ?? 1
  )
  if (!artifactId || !Number.isFinite(baseRevision)) return null

  const request =
    /User request:\s*([\s\S]+)$/i.exec(inputText)?.[1]?.trim() ||
    "Polish this file."

  return {
    type: "artifact.edit_plan",
    artifactId,
    agentId: agentId || "main",
    baseRevision,
    operations: [
      {
        type: "append",
        markdown: `## Ditto Draft Note\n\n${request}`,
      },
    ],
    summary: "Added a structured draft note to the file.",
  }
}

// Cancel an active prompt streaming request
