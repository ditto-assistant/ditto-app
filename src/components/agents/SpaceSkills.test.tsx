import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { availableSkills, writeSkillFolder } from "@/api/agentSkills"
import { SpaceSkills } from "./SpaceSkills"

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useCachedAccessibleKnowledgeGraphs: () => () => [
    { kgID: "here", name: "Home", canWrite: true },
    { kgID: "there", name: "Studio", canWrite: true },
    { kgID: "read", name: "Read only", canWrite: false },
  ],
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: () => Promise.resolve(true),
  }),
}))
vi.mock("@/api/agentSkills", async (orig) => ({
  ...(await orig<typeof import("@/api/agentSkills")>()),
  writeSkillFolder: vi.fn(async () => ({ ok: true })),
}))
const skill = {
  name: "report",
  description: "Report",
  markdown: "A",
  enabled: true,
  requiredApps: [],
}
const folder = {
  id: "one",
  home: "here",
  owner: "person",
  revision: 2,
  skill,
  files: { "SKILL.md": "A" },
}
function mount(kg: string, uid: string, refresh = async () => {}) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <SpaceSkills
        folders={[folder]}
        kg={kg}
        principal={() => ({ uid }) as User}
        sameScope={() => true}
        refresh={refresh}
      />
    </QueryClientProvider>
  ))
  fireEvent.click(screen.getByText(/\/report/))
}
describe("space skill folders", () => {
  it("prevents repeated Enter from toggling an existing skill folder", () => {
    mount("here", "person")
    const summary = screen.getByText(/\/report/)
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(summary, held)).toBe(false)
    expect(fireEvent.keyDown(summary, { ...held, isComposing: true })).toBe(
      true
    )
    expect(fireEvent.keyDown(summary, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(summary, { key: "Enter" })
    expect(fireEvent.keyDown(summary, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(summary, { key: " " })).toBe(true)
  })
  it("exposes the folder disclosure and restores blank labels when the draft is cleared", () => {
    mount("here", "person")
    const toggle = screen.getByRole("button", { name: "New skill folder" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAccessibleName("Cancel")
    fireEvent.input(screen.getByLabelText("SKILL.md"), {
      target: { value: "Draft" },
    })
    flush()
    expect(toggle).toHaveAccessibleName("Hide")
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAccessibleName("Resume draft")
    fireEvent.click(toggle)
    flush()
    expect(screen.getByLabelText("SKILL.md")).toHaveValue("Draft")
    fireEvent.input(screen.getByLabelText("SKILL.md"), {
      target: { value: " " },
    })
    flush()
    expect(toggle).toHaveAccessibleName("Cancel")
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAccessibleName("New skill folder")
  })
  it("does not toggle the new folder closed on repeated Enter", () => {
    mount("here", "person")
    const toggle = screen.getByText("New skill folder")
    expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
    fireEvent.click(toggle)
    flush()
    const cancel = screen.getByText("Cancel")
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(cancel, held)).toBe(false)
    expect(fireEvent.keyDown(cancel, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(cancel, { key: "Enter" })).toBe(true)
  })
  it.each(["keyboard", "pointer"])(
    "keeps folder editing focus local for %s input",
    (input) => {
      mount("here", "person")
      const keyboard = input === "keyboard"
      const click = { detail: keyboard ? 0 : 1 }
      const edit = screen.getByText("Edit files")
      edit.focus()
      fireEvent.click(edit, click)
      flush()
      const field = screen.getByLabelText("SKILL.md")
      expect(document.activeElement === field).toBe(keyboard)
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(field, held)).toBe(!keyboard)
      expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(field, held)).toBe(true)
      const cancel = screen.getByText("Cancel")
      cancel.focus()
      fireEvent.click(cancel, click)
      flush()
      const returned = screen.getByText("Edit files")
      expect(document.activeElement === returned).toBe(keyboard)
      expect(fireEvent.keyDown(returned, held)).toBe(false)
      expect(fireEvent.keyDown(returned, { key: "Enter" })).toBe(true)
    }
  )
  it("blocks Enter carried from Add file but allows typing newlines", () => {
    mount("here", "person")
    fireEvent.click(screen.getByText("Edit files"))
    flush()
    const file = "references/style.md"
    fireEvent.input(screen.getByLabelText("Reference path"), {
      target: { value: file },
    })
    flush()
    fireEvent.click(screen.getByText("Add file"), { detail: 0 })
    flush()
    const field = screen.getByLabelText(file)
    expect(field).toHaveFocus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(field, held)).toBe(false)
    expect(fireEvent.keyDown(field, held)).toBe(false)
    expect(fireEvent.keyDown(field, { ...held, keyCode: 229 })).toBe(true)
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(field, held)).toBe(true)
  })
  it("shares only with a writable destination and pins the current revision", async () => {
    mount("here", "person")
    expect(screen.queryByText("Read only")).toBeNull()
    fireEvent.change(screen.getByLabelText("Destination space"), {
      target: { value: "there" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await waitFor(() =>
      expect(writeSkillFolder).toHaveBeenCalledWith(
        "here",
        { uid: "person" },
        { action: "share", id: "one", revision: 2, target: "there" }
      )
    )
  })
  it("explains rejected paths after blur and clears errors on correction or removal", () => {
    mount("here", "person")
    fireEvent.click(screen.getByText("Edit files"))
    flush()
    const input = screen.getByLabelText("Reference path")
    const add = screen.getByRole("button", { name: "Add file" })
    const enter = (value: string) => {
      fireEvent.input(input, { target: { value } })
      flush()
      expect(input).not.toHaveAttribute("aria-invalid")
      fireEvent.blur(input)
      flush()
    }
    enter("")
    expect(add).toBeDisabled()
    expect(input).not.toHaveAttribute("aria-describedby")
    for (const path of ["references/style.pdf", "../style.md"]) {
      enter(path)
      expect(add).toBeDisabled()
      expect(input).toHaveAttribute("aria-invalid", "true")
      expect(input).toHaveAccessibleDescription(/Use a relative path/)
    }
    const file = "references/style.md"
    enter(file)
    expect(input).not.toHaveAttribute("aria-describedby")
    expect(add).toBeEnabled()
    fireEvent.click(add)
    flush()
    enter(file)
    expect(input).toHaveAccessibleDescription(/already exists/)
    expect(add).toBeDisabled()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove file references/style.md" })
    )
    flush()
    expect(input).not.toHaveAttribute("aria-invalid")
    expect(input).not.toHaveAttribute("aria-describedby")
    expect(add).toBeEnabled()
  })
  it("names removal by path and keeps focus at the folder limit", () => {
    mount("here", "person")
    fireEvent.click(screen.getByText("Edit files"))
    flush()
    for (let i = 1; i <= 8; i++) {
      const file = `references/${i}.md`
      fireEvent.input(screen.getByLabelText("Reference path"), {
        target: { value: file },
      })
      flush()
      fireEvent.click(screen.getByText("Add file"))
      flush()
      expect(screen.getByLabelText(file)).toHaveFocus()
    }
    expect(screen.queryByLabelText("Reference path")).toBeNull()
    for (const file of ["references/3.md", "references/6.md"]) {
      const remove = screen.getByRole("button", { name: `Remove file ${file}` })
      remove.focus()
      fireEvent.click(remove)
      flush()
      expect(screen.queryByLabelText(file)).toBeNull()
      expect(screen.getByLabelText("Reference path")).toHaveFocus()
    }
  })
  it.each([
    ["New skill folder", "Create folder", "create"],
    ["Edit files", "Save everywhere", "update"],
  ])(
    "freezes the draft during %s and restores it after failure",
    async (open, submit, verb) => {
      mount("here", "person")
      fireEvent.click(screen.getByText(open))
      flush()
      const markdown = screen.getByLabelText("SKILL.md")
      const path = screen.getByLabelText("Reference path")
      const add = screen.getByText("Add file")
      const file = "references/style.md"
      fireEvent.input(markdown, { target: { value: "Alpha" } })
      fireEvent.input(path, { target: { value: file } })
      flush()
      fireEvent.click(add)
      flush()
      const reference = screen.getByLabelText(file)
      const remove = screen.getByText("Remove file")
      const cancel = screen.getByText(verb === "create" ? "Hide" : "Cancel")
      fireEvent.input(path, { target: { value: "references/next.md" } })
      flush()
      expect(add).toBeEnabled()

      const pending = Promise.withResolvers<{ ok: true }>()
      vi.mocked(writeSkillFolder).mockReturnValueOnce(pending.promise)
      fireEvent.click(screen.getByText(submit))
      flush()
      for (const field of [markdown, reference, path]) {
        expect(field).toHaveAttribute("readonly")
      }
      for (const button of [add, remove, cancel]) expect(button).toBeDisabled()

      pending.reject(new TypeError("Failed to fetch"))
      await screen.findByText(
        `Couldn't ${verb} the skill folder. Check your connection and try again.`
      )
      expect(markdown).toHaveValue("Alpha")
      for (const field of [markdown, reference, path]) {
        expect(field).not.toHaveAttribute("readonly")
      }
      for (const button of [add, remove, cancel]) expect(button).toBeEnabled()

      fireEvent.input(markdown, { target: { value: "Bravo" } })
      flush()
      fireEvent.click(screen.getByText(submit))
      await waitFor(() =>
        expect(screen.queryByLabelText("SKILL.md")).toBeNull()
      )
      expect(writeSkillFolder).toHaveBeenLastCalledWith(
        "here",
        { uid: "person" },
        expect.objectContaining({
          files: { "SKILL.md": "Bravo", [file]: "" },
        })
      )
    }
  )
  it.each([
    ["New skill folder", "Create folder", "Hide"],
    ["Edit files", "Save everywhere", "Cancel"],
  ])(
    "clears the failure when the %s form closes",
    async (open, submit, dismiss) => {
      mount("here", "person")
      fireEvent.click(screen.getByText(open))
      flush()
      fireEvent.input(screen.getByLabelText("SKILL.md"), {
        target: { value: "Alpha" },
      })
      flush()
      vi.mocked(writeSkillFolder).mockRejectedValueOnce(
        new TypeError("Failed to fetch")
      )
      fireEvent.click(screen.getByText(submit))
      await screen.findByText(/the skill folder\. Check your connection/)
      fireEvent.click(screen.getByText(dismiss))
      flush()
      expect(screen.queryByText(/the skill folder\./)).toBeNull()
    }
  )
  it("saves the instructions and linked file as one revision", async () => {
    mount("here", "person")
    fireEvent.click(screen.getByText("Edit files"))
    flush()
    const file = "references/style.md"
    fireEvent.input(screen.getByLabelText("Reference path"), {
      target: { value: file },
    })
    flush()
    fireEvent.click(screen.getByText("Add file"))
    flush()
    fireEvent.input(screen.getByLabelText("SKILL.md"), {
      target: { value: "See references/style.md" },
    })
    flush()
    fireEvent.input(screen.getByLabelText(file), {
      target: { value: "Be concise." },
    })
    flush()
    fireEvent.click(screen.getByText("Save everywhere"))
    await waitFor(() =>
      expect(writeSkillFolder).toHaveBeenCalledWith(
        "here",
        { uid: "person" },
        {
          action: "edit",
          id: "one",
          revision: 2,
          files: {
            "SKILL.md": "See references/style.md",
            [file]: "Be concise.",
          },
        }
      )
    )
  })
  it("lets a receiving editor disconnect without editing the source", () => {
    mount("there", "recipient")
    expect(screen.queryByText("Edit files")).toBeNull()
    expect(screen.getByText("Disconnect")).toBeTruthy()
  })
  it("keeps a successful save when refreshing fails", async () => {
    mount("here", "person", async () => {
      throw new Error("offline")
    })
    fireEvent.click(screen.getByText("Edit files"))
    flush()
    fireEvent.click(screen.getByText("Save everywhere"))
    expect(
      await screen.findByText("Saved. Reopen Skills to refresh the list.")
    ).toBeTruthy()
    expect(screen.queryByText("Save everywhere")).toBeNull()
  })
  it("deduplicates folder names in the picker", () => {
    expect(
      availableSkills({
        scope: { userId: "u", agentId: "a", kgId: "here" },
        revision: 1,
        skills: [],
        folders: [folder, { ...folder, id: "two" }],
      })
    ).toEqual([skill])
  })
  it("never re-enables a disabled local name", () => {
    const disabled = { ...skill, enabled: false }
    expect(
      availableSkills({
        scope: { userId: "u", agentId: "a", kgId: "here" },
        revision: 1,
        skills: [disabled],
        folders: [folder],
      })
    ).toEqual([disabled])
  })
})
