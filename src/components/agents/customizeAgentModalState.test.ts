import { createStore, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import {
  closeCustomizeAgentModal,
  customizeAgentTarget,
  openCustomizeAgentModal,
} from "./customizeAgentModalState"

afterEach(() => closeCustomizeAgentModal())

describe("openCustomizeAgentModal", () => {
  it("detaches the live row so a refetch cannot rewrite the open form", () => {
    {
      const [rows, setRows] = createStore<{ list: ChatAgent[] }>({
        list: [{ id: "agent-1", name: "Research" } as ChatAgent],
      })
      openCustomizeAgentModal(rows.list[0], { focusField: "name" })
      flush()

      // A background refetch reconciles the directory row in place.
      setRows((draft) => {
        draft.list[0].name = "Renamed elsewhere"
      })
      flush()

      expect(rows.list[0].name).toBe("Renamed elsewhere")
      expect(customizeAgentTarget()?.agent.name).toBe("Research")
      expect(customizeAgentTarget()?.focusField).toBe("name")
    }
  })
})
