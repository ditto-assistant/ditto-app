import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import AgentActionsMenu from "./AgentActionsMenu"

vi.mock("./MergeAgentsDialog", () => ({ default: () => null }))
vi.mock("./MoveAgentDialog", () => ({ default: () => null }))
vi.mock("./TransferAgentDialog", () => ({ default: () => null }))

const dictionaries = import.meta.glob<Record<string, string>>(
  "../../locales/*.json",
  { eager: true, import: "default" }
)

const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollIntoView"
)

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (scrollIntoViewDescriptor)
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollIntoView",
      scrollIntoViewDescriptor
    )
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
})

describe("personal Ditto configuration terminology", () => {
  it.each(Object.entries(dictionaries))(
    "localizes configuration copy and action names in %s",
    async (path, dictionary) => {
      const locale = path.split("/").at(-1)!.replace(".json", "")
      for (const key of [
        "Ditto updated",
        "Failed to update Ditto",
        "Edit Ditto",
        "New Ditto",
        "Ditto name",
        "Create Ditto",
        "What is this Ditto for?",
        "This Ditto uses context owned by another member. Its subjects, memories, and notes are managed by that member. You can edit its name, details, and tool access here.",
        "Ditto context could not be loaded. Retry before saving.",
        "Loading Ditto context...",
        "Give this Ditto a head start with relevant subjects, memories, or notes.",
        "Add free-form context or instructions for this Ditto.",
        "Ditto actions",
        "Merge into another Ditto…",
      ])
        expect(dictionary[key], `${locale}: ${key}`).toBeTruthy()
      const agent = ChatAgentSchema.parse({
        id: "agent-work",
        name: "Research agent",
      })
      render(() => (
        <TranslationProvider
          translations={{ [locale]: dictionary }}
          locale={locale}
          sourceLocale="en"
        >
          <AgentActionsMenu agent={agent} agents={[agent]} currentKgID="" />
        </TranslationProvider>
      ))
      const trigger = screen.getByRole("button", {
        name: dictionary["Ditto actions"],
      })
      trigger.focus()
      await fireEvent.keyDown(trigger, { key: "ArrowDown" })
      expect(
        await screen.findByRole("menuitem", {
          name: dictionary["Merge into another Ditto…"],
        })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", {
          name:
            dictionary["Move to another Space…"] ?? "Move to another Space…",
        })
      ).toBeInTheDocument()
      expect(agent.name).toBe("Research agent")
      expect(agent.id).toBe("agent-work")
    }
  )
})
