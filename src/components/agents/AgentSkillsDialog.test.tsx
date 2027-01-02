import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { createSignal } from "solid-js"
import { createStore } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import * as skillMarkdown from "@/lib/skillMarkdown"
import { createTopDrawerDialogSlot } from "@/lib/topDrawer"
import type { AgentSkillsView } from "@/api/agentSkills"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  imported: vi.fn(),
  api: vi.fn(),
  closed: vi.fn(),
  refetch: vi.fn(),
  user: () => ({ uid: "user-a" }),
  graph: () => "",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user(),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPI: async (url: string) => {
    try {
      return { ok: await mocks.api(url) }
    } catch (err) {
      return { err }
    }
  },
  fetchDittoAPIOrThrow: (url: string) => mocks.api(url),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.graph(),
}))
const initial: AgentSkillsView = {
  scope: { userId: "user-a", agentId: "main", kgId: "" },
  revision: 7,
  skills: [
    {
      name: "meeting-prep",
      description: "Prepare a meeting",
      markdown: "Read notes",
      requiredApps: ["jira"],
      enabled: true,
    },
  ],
}
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => {
    const [failed, setFailed] = createSignal(false)
    return {
      get isSuccess() {
        return !failed()
      },
      isPending: false,
      isPaused: false,
      isFetchedAfterMount: true,
      get isError() {
        return failed()
      },
      data: createStore(structuredClone(initial))[0],
      refetch: async (...args: unknown[]) => {
        const result = await mocks.refetch(...args)
        setFailed(!!result.isError)
        return result
      },
    }
  },
}))
vi.mock("@/api/agentSkills", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentSkills")>()),
  saveAgentSkills: (...args: unknown[]) => mocks.save(...args),
  importAgentSkill: (...args: unknown[]) => mocks.imported(...args),
}))
import { AgentSkillsDialog } from "./AgentSkillsDialog"

/** Connectors with Gmail, Google Calendar, Ditto's Subnet and one MCP server. */
function answerAppLookup(url: string) {
  if (url.startsWith("/api/v5/connected-apps"))
    return { apps: [{ id: "sn118", name: "Subnet 118" }] }
  if (url.startsWith("/api/v5/branded-connectors"))
    return { connectors: [{ id: "leadpoet", name: "Leadpoet" }] }
  if (url.startsWith("/api/v2/mcp/servers"))
    return { servers: [{ id: "1", name: "Team Wiki" }] }
  const query = new URL(url, "https://test").searchParams.get("query") ?? ""
  return {
    apps: [
      { slug: "gmail", name: "Gmail" },
      { slug: "googlecalendar", name: "Google Calendar" },
      { slug: "googlecalendar_beta", name: "Google Calendar Beta" },
    ].filter((app) =>
      app.name.toLowerCase().includes(query.toLowerCase().slice(0, 5))
    ),
  }
}

function show(drawerPriority = false) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmationDialogProvider>
        <AgentSkillsDialog
          drawerPriority={drawerPriority}
          agentId="main"
          agentName="Main Ditto"
          onClose={mocks.closed}
        />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = () => ({ uid: "user-a" })
  mocks.graph = () => ""
  mocks.api.mockImplementation(async (url: string) => answerAppLookup(url))
  mocks.refetch.mockResolvedValue({ data: structuredClone(initial) })
})
afterEach(() => {
  cleanup()
  delete initial.folders
  vi.restoreAllMocks()
})

describe("AgentSkillsDialog", () => {
  it("keeps unsaved edits when closing or reloading is cancelled", async () => {
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, { target: { value: "Unsaved work" } })
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard skill changes?" })
      ).toBeNull()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload saved skills" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard skill changes?" })
      ).toBeNull()
    )
    expect(mocks.closed).not.toHaveBeenCalled()
    expect(mocks.refetch).not.toHaveBeenCalled()
    expect(textarea).toHaveValue("Unsaved work")
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload saved skills" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => expect(textarea).toHaveValue("Read notes"))
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await waitFor(() => expect(mocks.closed).toHaveBeenCalledTimes(1))
  })
  it("protects edited folders independently until cancelled or reverted", async () => {
    initial.folders = ["one", "two"].map((id) => ({
      id,
      owner: "user-a",
      home: "user_memories_user-a",
      revision: 1,
      skill: { ...initial.skills[0], name: id },
      files: { "SKILL.md": id },
    }))
    show()
    for (const id of ["one", "two"]) {
      const summary = await screen.findByText(new RegExp("/" + id))
      await fireEvent.click(summary)
      await fireEvent.click(
        within(summary.closest("details")!).getByText("Edit files")
      )
    }
    const [first, second] = screen.getAllByLabelText("SKILL.md")
    await fireEvent.input(first, { target: { value: "First draft" } })
    await fireEvent.input(second, { target: { value: "Second draft" } })
    await fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    const close = () =>
      fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await close()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() => expect(screen.queryByText("Keep editing")).toBeNull())
    expect(mocks.closed).not.toHaveBeenCalled()
    expect(second).toHaveValue("Second draft")
    await fireEvent.input(second, { target: { value: "two" } })
    await close()
    await waitFor(() => expect(mocks.closed).toHaveBeenCalledTimes(1))
  })
  it.each(["SKILL.md", "references/style.md"])(
    "protects %s in a collapsed new folder on close but not reload",
    async (file) => {
      show()
      const click = async (name: string) =>
        fireEvent.click(await screen.findByRole("button", { name }))
      await click("New skill folder")
      if (file !== "SKILL.md") {
        await fireEvent.input(screen.getByLabelText("Reference path"), {
          target: { value: file },
        })
        await click("Add file")
      }
      await fireEvent.input(screen.getByLabelText(file), {
        target: { value: "Folder draft" },
      })
      await click("Cancel")
      expect(screen.getByRole("button", { name: "Save skills" })).toBeDisabled()
      await click("Reload saved skills")
      await screen.findByText("Loaded the latest saved skills.")
      await click("Close")
      await click("Keep editing")
      await waitFor(() => expect(screen.queryByText("Keep editing")).toBeNull())
      expect(mocks.closed).not.toHaveBeenCalled()
      await click("New skill folder")
      expect(screen.getByLabelText(file)).toHaveValue("Folder draft")
      await click("Close")
      await click("Discard changes")
      await waitFor(() => expect(mocks.closed).toHaveBeenCalledTimes(1))
    }
  )
  it("keeps the skill import open when Enter is held", async () => {
    show()
    const summary = await screen.findByText("Import a SKILL.md")
    const details = summary.closest("details")!
    const enter = async (repeat: boolean) => {
      if (fireEvent.keyDown(summary, { key: "Enter", repeat }))
        await fireEvent.click(summary, { detail: 0 })
    }
    await enter(false)
    expect(details.open).toBe(true)
    await enter(true)
    expect(details.open).toBe(true)
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(summary, { ...held, isComposing: true })).toBe(
      true
    )
    expect(fireEvent.keyDown(summary, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(summary, { key: "Enter" })
    await enter(false)
    expect(details.open).toBe(false)
    await fireEvent.click(summary)
    expect(details.open).toBe(true)
  })
  it.each(["collapsed", "expanded"])(
    "keeps the %s folder with unbroken text inside the Skills dialog",
    async (state) => {
      const name = "w".repeat(64)
      const markdown = "x".repeat(200)
      initial.folders = [
        {
          id: "report",
          owner: "user-a",
          home: "user_memories_user-a",
          revision: 1,
          skill: { ...initial.skills[0], name },
          files: { "SKILL.md": markdown },
        },
      ]
      show()
      const summary = await screen.findByText(new RegExp("/" + name))
      if (state === "expanded") {
        await fireEvent.click(summary)
        expect(screen.getByText(markdown)).toHaveClass("wrap-anywhere")
      } else {
        expect(summary).toHaveClass("wrap-anywhere")
      }
      expect(summary.closest("fieldset")).toHaveClass("min-w-0")
    }
  )
  it("lets the Markdown file picker shrink on narrow screens", async () => {
    show()
    await fireEvent.click(await screen.findByText("Import a SKILL.md"))
    expect(screen.getByLabelText("Choose Markdown file")).toHaveClass(
      "w-full",
      "min-w-0"
    )
  })
  it("recovers from a rejected file without losing pasted Markdown", async () => {
    show()
    await fireEvent.click(await screen.findByText("Import a SKILL.md"))
    const picker = screen.getByLabelText("Choose Markdown file")
    const source = screen.getByLabelText("Or paste a skill")
    await fireEvent.input(source, { target: { value: "Keep me" } })
    const oversized = new File(["x".repeat(65537)], "large.md")
    await fireEvent.change(picker, { target: { files: [oversized] } })
    expect(await screen.findByText(/at most 64 KiB/)).toBeVisible()
    expect(source).toHaveValue("Keep me")
    const valid = new File(["Valid"], "valid.md")
    Object.defineProperty(valid, "text", { value: async () => "Valid" })
    await fireEvent.change(picker, { target: { files: [valid] } })
    await waitFor(() => expect(source).toHaveValue("Valid"))
    expect(screen.queryByText(/at most 64 KiB/)).toBeNull()

    // Synthetic file changes don't populate the native filename in jsdom.
    Object.defineProperty(picker, "value", {
      value: valid.name,
      writable: true,
    })
    await fireEvent.input(source, { target: { value: "Edited" } })
    expect(picker).toHaveValue("")
    await fireEvent.change(picker, { target: { files: [valid] } })
    await waitFor(() => expect(source).toHaveValue("Valid"))
  })
  it("clears read errors and ignores a slow file after manual correction", async () => {
    show()
    await fireEvent.click(await screen.findByText("Import a SKILL.md"))
    const picker = screen.getByLabelText("Choose Markdown file")
    const source = screen.getByLabelText("Or paste a skill")
    const file = new File(["Old"], "old.md")
    const read = Promise.withResolvers<string>()
    Object.defineProperty(file, "text", {
      value: vi
        .fn()
        .mockRejectedValueOnce(new Error())
        .mockReturnValueOnce(read.promise),
    })
    await fireEvent.change(picker, { target: { files: [file] } })
    expect(await screen.findByText("Couldn't read this file.")).toBeVisible()
    await fireEvent.input(source, { target: { value: "First paste" } })
    expect(screen.queryByText("Couldn't read this file.")).toBeNull()
    await fireEvent.change(picker, { target: { files: [file] } })
    const button = screen.getByRole("button", { name: "Import as draft" })
    expect(button).toBeDisabled()
    await fireEvent.input(source, { target: { value: "Later paste" } })
    read.resolve("Old")
    await read.promise
    expect(source).toHaveValue("Later paste")
    expect(button).toBeEnabled()
  })
  it("protects pending Markdown on close but retains it on reload", async () => {
    show()
    await fireEvent.click(await screen.findByText("Import a SKILL.md"))
    const source = screen.getByLabelText("Or paste a skill")
    await fireEvent.input(source, { target: { value: "# draft notes" } })
    expect(screen.getByRole("button", { name: "Save skills" })).toBeDisabled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload saved skills" })
    )
    await screen.findByText("Loaded the latest saved skills.")
    expect(source).toHaveValue("# draft notes")
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard skill changes?" })
      ).toBeNull()
    )
    expect(mocks.closed).not.toHaveBeenCalled()
    expect(source).toHaveValue("# draft notes")
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => expect(mocks.closed).toHaveBeenCalledTimes(1))
  })
  it("identifies the active skill when creating and switching drafts", async () => {
    show()
    const active = () => screen.getByRole("button", { pressed: true })
    await screen.findByRole("button", { name: "meeting-prep" })
    expect(active()).toHaveAccessibleName("meeting-prep")
    await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
    expect(active()).toHaveAccessibleName("new-skill")
    await fireEvent.click(
      screen.getByRole("button", { name: "meeting-prep", pressed: false })
    )
    expect(active()).toHaveAccessibleName("meeting-prep")
    expect(screen.getByLabelText("Name")).toHaveValue("meeting-prep")
  })
  it("wraps maximum-length skill names without shortening the label", async () => {
    show()
    const name = "w".repeat(64)
    await fireEvent.input(await screen.findByLabelText("Name"), {
      target: { value: name },
    })
    expect(screen.getByRole("button", { name })).toHaveClass(
      "max-w-full",
      "h-auto",
      "whitespace-normal",
      "wrap-anywhere"
    )
  })
  it("enables saving required apps before blur and rejects duplicate names", async () => {
    show()
    await fireEvent.input(
      await screen.findByLabelText("Required apps (comma separated)"),
      { target: { value: "gmail" } }
    )
    expect(screen.getByRole("button", { name: "Save skills" })).toBeEnabled()
    await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
    await fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "meeting-prep" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await screen.findByText(
      "Each skill must have a unique name. Rename the duplicate before saving."
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("clears the duplicate warning when the last conflicting sibling is renamed", async () => {
    show()
    const add = await screen.findByRole("button", { name: "New skill" })
    const rename = (value: string) =>
      fireEvent.input(screen.getByLabelText("Name"), { target: { value } })
    const matches = () =>
      screen.getAllByRole("button", { name: "meeting-prep" })
    for (let i = 0; i < 2; i++) {
      await fireEvent.click(add)
      await rename("meeting-prep")
    }
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await screen.findByText(/Each skill must have a unique name/)
    await fireEvent.click(matches()[0])
    await rename("weekly-review")
    await fireEvent.click(matches()[0])
    expect(screen.getByLabelText("Name")).toBeInvalid()
    await fireEvent.click(matches()[1])
    await rename("daily-review")
    await fireEvent.click(matches()[0])
    expect(screen.getByLabelText("Name")).toBeValid()
    expect(screen.getByLabelText("Name")).not.toHaveAttribute(
      "aria-describedby"
    )
    expect(screen.queryByText(/Each skill must have a unique name/)).toBeNull()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it.each(["", "Meeting Prep", "-prep"])(
    "explains the name %j beside the field instead of sending it",
    async (name) => {
      show()
      const input = await screen.findByLabelText("Name")
      await fireEvent.input(input, { target: { value: name } })
      if (!name)
        expect(
          screen.getByRole("button", { name: "Unnamed skill" })
        ).toBeVisible()
      // The skill to fix is opened again if another one is on screen.
      await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
      await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
      const field = screen.getByLabelText("Name")
      expect(field).toHaveValue(name)
      expect(field).toHaveFocus()
      expect(field).toHaveAccessibleDescription(
        "Use lowercase words joined by hyphens, like meeting-prep."
      )
      expect(field).toBeInvalid()
      expect(mocks.save).not.toHaveBeenCalled()
      await fireEvent.input(field, { target: { value: "weekly-review" } })
      expect(field).toBeValid()
    }
  )
  it("clears download feedback when switching or creating skills", async () => {
    show()
    const click = async (name: string) =>
      fireEvent.click(await screen.findByRole("button", { name }))
    await click("New skill")
    await fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "INVALID" },
    })
    await click("Download SKILL.md")
    const warning = /Choose a lowercase skill name/
    expect(screen.getByText(warning)).toBeVisible()
    await click("meeting-prep")
    expect(screen.queryByText(warning)).toBeNull()
    await click("INVALID")
    expect(screen.queryByText(warning)).toBeNull()
    await click("Download SKILL.md")
    expect(screen.getByText(warning)).toBeVisible()
    await click("New skill")
    expect(screen.queryByText(warning)).toBeNull()

    await click("meeting-prep")
    vi.spyOn(skillMarkdown, "downloadSkill").mockReturnValue(undefined)
    await click("Download SKILL.md")
    expect(screen.getByText(/Downloaded SKILL.md/)).toBeVisible()
    await click("INVALID")
    expect(screen.queryByText(/Downloaded SKILL.md/)).toBeNull()
  })
  it("downloads the skill only once per Enter press", async () => {
    const download = vi
      .spyOn(skillMarkdown, "downloadSkill")
      .mockReturnValue(undefined)
    show()
    const button = await screen.findByRole("button", {
      name: "Download SKILL.md",
    })
    button.focus()
    const enter = async (repeat: boolean) => {
      if (fireEvent.keyDown(button, { key: "Enter", repeat }))
        await fireEvent.click(button, { detail: 0 })
    }
    await enter(false)
    await enter(true)
    expect(download).toHaveBeenCalledTimes(1)
    await fireEvent.keyUp(button, { key: "Enter" })
    await enter(false)
    expect(download).toHaveBeenCalledTimes(2)
  })
  it("adds only one skill per Enter press", async () => {
    show()
    const add = await screen.findByRole("button", { name: "New skill" })
    add.focus()
    const enter = async (repeat: boolean) => {
      if (fireEvent.keyDown(add, { key: "Enter", repeat }))
        await fireEvent.click(add, { detail: 0 })
    }
    await enter(false)
    await enter(true)
    expect(screen.getByLabelText("Name")).toHaveValue("new-skill")
    await fireEvent.keyUp(add, { key: "Enter" })
    await enter(false)
    expect(screen.getByLabelText("Name")).toHaveValue("new-skill-2")
  })
  it("asks for instructions when a new skill has none", async () => {
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "New skill" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    const field = screen.getByLabelText("Markdown instructions")
    expect(field).toHaveFocus()
    expect(field).toHaveAccessibleDescription("Add instructions before saving.")
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("blocks Enter carried from Save but allows newlines in instructions", async () => {
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "New skill" })
    )
    const save = screen.getByRole("button", { name: "Save skills" })
    save.focus()
    await fireEvent.click(save, { detail: 0 })
    const field = screen.getByLabelText("Markdown instructions")
    expect(field).toHaveFocus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(field, held)).toBe(false)
    expect(fireEvent.keyDown(field, held)).toBe(false)
    expect(fireEvent.keyDown(field, { ...held, keyCode: 229 })).toBe(true)
    expect(field).toHaveAccessibleDescription("Add instructions before saving.")
    await fireEvent.keyUp(field, { key: "Enter" })
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(field, held)).toBe(true)
  })
  it("localizes the skill list and the disabled state before saving", async () => {
    render(() => (
      <TranslationProvider
        locale="es"
        translations={{
          es: {
            "Agent skills": "Habilidades del agente",
            Disabled: "Deshabilitado",
          },
        }}
      >
        <QueryClientProvider client={new QueryClient()}>
          <ConfirmationDialogProvider>
            <AgentSkillsDialog
              agentId="main"
              agentName="Main Ditto"
              onClose={mocks.closed}
            />
          </ConfirmationDialogProvider>
        </QueryClientProvider>
      </TranslationProvider>
    ))
    const toggle = await screen.findByLabelText("Available to this agent")
    await fireEvent.click(toggle)
    const list = screen.getByRole("group", { name: "Habilidades del agente" })
    expect(
      within(list).getByRole("button", { name: "meeting-prep (Deshabilitado)" })
    ).toBeVisible()
    await fireEvent.click(toggle)
    expect(
      within(list).getByRole("button", { name: "meeting-prep" })
    ).toBeVisible()
  })

  it("doesn't say a disabled skill is available", async () => {
    mocks.save.mockImplementation((_agent, _kg, view) => Promise.resolve(view))
    show()
    await fireEvent.click(
      await screen.findByLabelText("Available to this agent")
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    expect(await screen.findByText("Saved")).toBeVisible()
  })
  it.each([true, false])(
    "returns focus to the skill list after removal (has survivor: %s)",
    async (hasSurvivor) => {
      mocks.save.mockImplementation((_agent, _kg, view) =>
        Promise.resolve(view)
      )
      show()
      const add = await screen.findByRole("button", { name: "New skill" })
      if (hasSurvivor) {
        await fireEvent.click(add)
        await fireEvent.input(screen.getByLabelText("Markdown instructions"), {
          target: { value: "Review notes" },
        })
      }
      await fireEvent.input(
        screen.getByLabelText("Required apps (comma separated)"),
        {
          target: { value: "gmail" },
        }
      )
      await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
      const status = await screen.findByText(/^Saved\./)
      const remove = screen.getByRole("button", { name: "Remove skill" })
      await waitFor(() => expect(remove).toBeEnabled())
      remove.focus()
      expect(remove).toHaveFocus()
      await fireEvent.click(remove, { detail: 0 })
      const target = hasSurvivor
        ? screen.getByRole("button", { name: "meeting-prep" })
        : add
      await waitFor(() => expect(target).toHaveFocus())
      expect(status).not.toBeInTheDocument()
      expect(mocks.save).toHaveBeenCalledOnce()
      if (hasSurvivor) {
        await fireEvent.click(target)
        expect(
          screen.getByLabelText("Required apps (comma separated)")
        ).toHaveValue("jira")
      }
    }
  )
  it("retains comma separators while typing and saves both required apps", async () => {
    mocks.save.mockImplementation((_agent, _kg, view) => Promise.resolve(view))
    show()
    const input = await screen.findByLabelText(
      "Required apps (comma separated)"
    )
    await fireEvent.input(input, { target: { value: "jira," } })
    expect(input).toHaveValue("jira,")
    await fireEvent.input(input, { target: { value: "jira, gmail" } })
    expect(input).toHaveValue("jira, gmail")
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        "main",
        "",
        expect.objectContaining({
          skills: [
            expect.objectContaining({ requiredApps: ["jira", "gmail"] }),
          ],
        }),
        { uid: "user-a" },
        expect.any(AbortSignal)
      )
    )
  })
  const appsField = () =>
    screen.findByLabelText("Required apps (comma separated)")
  const saveApps = async (value: string) => {
    mocks.save.mockImplementation((_agent, _kg, view) => Promise.resolve(view))
    show()
    await fireEvent.input(await appsField(), { target: { value } })
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
  }
  const savedApps = async () => {
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
    return mocks.save.mock.calls[0]![2].skills[0].requiredApps
  }
  it("saves the apps people name, whatever Connectors calls them inside", async () => {
    await saveApps(
      "Google Calendar, google  calendar, JIRA, github, Subnet 118, Leadpoet, team wiki"
    )
    expect(await savedApps()).toEqual([
      "googlecalendar",
      "jira",
      "github",
      "sn118",
      "leadpoet",
      "team-wiki",
    ])
  })
  it("names the apps it can't find and saves nothing", async () => {
    await saveApps("Google Calendar, nosuchapp, <b>")
    const field = await appsField()
    await waitFor(() =>
      expect(field).toHaveAccessibleDescription(
        "Not found in Connectors: nosuchapp, <b>. Check the spelling, or remove what you don't need."
      )
    )
    expect(field).toBeInvalid()
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveValue("Google Calendar, nosuchapp, <b>")
    expect(mocks.save).not.toHaveBeenCalled()
    await fireEvent.input(field, { target: { value: "Google Calendar" } })
    expect(field).toBeValid()
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    expect(await savedApps()).toEqual(["googlecalendar"])
  })
  it("opens the skill with the unknown app", async () => {
    show()
    await fireEvent.input(await appsField(), { target: { value: "nosuchapp" } })
    await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
    await fireEvent.input(screen.getByLabelText("Markdown instructions"), {
      target: { value: "Review notes" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await screen.findByText(/^Not found in Connectors: nosuchapp\./)
    expect(await appsField()).toHaveValue("nosuchapp")
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("doesn't look up apps that are already saved", async () => {
    await saveApps("jira")
    expect(await savedApps()).toEqual(["jira"])
    expect(mocks.api).not.toHaveBeenCalled()
  })
  it("still saves slugs, but not names, while the app list is down", async () => {
    mocks.api.mockRejectedValue(new TypeError("Failed to fetch"))
    await saveApps("Google Calendar")
    await screen.findByText(
      "Couldn't check the required apps. Check your connection and try again."
    )
    expect(mocks.save).not.toHaveBeenCalled()
    const field = await appsField()
    const button = screen.getByRole("button", { name: "Save skills" })
    await waitFor(() => expect(button).toBeEnabled())
    await fireEvent.input(field, { target: { value: "googlecalendar" } })
    await fireEvent.click(button)
    expect(await savedApps()).toEqual(["googlecalendar"])
  })
  it("puts slugs in a download and names an unknown app instead", async () => {
    const downloaded = vi
      .spyOn(skillMarkdown, "downloadSkill")
      .mockImplementation(() => {})
    show()
    const field = await appsField()
    await fireEvent.input(field, { target: { value: "Google Calendar" } })
    const button = screen.getByRole("button", { name: "Download SKILL.md" })
    await fireEvent.click(button)
    await waitFor(() =>
      expect(downloaded).toHaveBeenCalledWith(
        expect.objectContaining({ requiredApps: ["googlecalendar"] })
      )
    )
    await fireEvent.input(field, { target: { value: "No Such App" } })
    await fireEvent.click(button)
    await waitFor(() => expect(field).toBeInvalid())
    expect(downloaded).toHaveBeenCalledOnce()
  })
  it("retains folder edits and discard protection across a failed reload", async () => {
    initial.folders = [
      {
        id: "report",
        owner: "user-a",
        home: "user_memories_user-a",
        revision: 1,
        skill: { ...initial.skills[0], name: "report" },
        files: { "SKILL.md": "Saved" },
      },
    ]
    mocks.refetch.mockResolvedValueOnce({ data: initial, isError: true })
    mocks.refetch.mockResolvedValue({ data: initial })
    show()
    await fireEvent.click(await screen.findByText(/\/report/))
    await fireEvent.click(screen.getByRole("button", { name: "Edit files" }))
    await fireEvent.input(screen.getByLabelText("SKILL.md"), {
      target: { value: "Unsaved report" },
    })
    const reload = screen.getByRole("button", { name: "Reload saved skills" })
    await fireEvent.click(reload)
    await screen.findByText("Couldn't load the saved skills. Try again.")
    expect(screen.getByLabelText("SKILL.md")).toHaveValue("Unsaved report")
    await fireEvent.click(reload)
    await screen.findByText("Loaded the latest saved skills.")
    expect(screen.getByLabelText("SKILL.md")).toHaveValue("Unsaved report")
    await fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await screen.findByRole("button", { name: "Keep editing" })
    expect(mocks.closed).not.toHaveBeenCalled()
  })
  it("reports reload failures and preserves the loaded draft", async () => {
    mocks.refetch.mockResolvedValue({ data: initial, isError: true })
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Reload saved skills" })
    )
    const error = await screen.findByText(
      "Couldn't load the saved skills. Try again."
    )
    await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
    await fireEvent.click(screen.getByRole("button", { name: "meeting-prep" }))
    expect(error).toBeVisible()
    expect(screen.getByLabelText("Markdown instructions")).toHaveValue(
      "Read notes"
    )
  })
  it("saves edited Markdown with the loaded revision and immutable principal", async () => {
    mocks.save.mockImplementation((_agent, _kg, view) =>
      Promise.resolve({ ...view, revision: 8 })
    )
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, {
      target: { value: "Read Jira issues and meeting notes." },
    })
    expect(textarea).toHaveValue("Read Jira issues and meeting notes.")
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        "main",
        "",
        expect.objectContaining({
          revision: 7,
          skills: [
            expect.objectContaining({
              markdown: "Read Jira issues and meeting notes.",
            }),
          ],
        }),
        { uid: "user-a" },
        expect.any(AbortSignal)
      )
    )
    await screen.findByText("Saved. Available to this agent in all its chats.")
  })
  describe("when the skills were saved elsewhere", () => {
    const refused = () =>
      new DittoBackendError({
        status: 409,
        message: "skills changed; reload before saving",
      })
    const prep = initial.skills[0]
    const greeting = {
      ...prep,
      name: "greeting-style",
      markdown: "Say hello",
      requiredApps: [],
    }
    /** A server that holds these skills and refuses an older revision. */
    const savedElsewhere = (skills: AgentSkillsView["skills"]) => {
      let server = { ...initial, skills, revision: 8 }
      mocks.api.mockImplementation(async (url: string) =>
        url.includes("/skills") ? structuredClone(server) : answerAppLookup(url)
      )
      mocks.save.mockImplementation(
        async (_agent, _kg, view: AgentSkillsView) => {
          if (view.revision !== server.revision) throw refused()
          server = { ...server, ...view, revision: server.revision + 1 }
          return structuredClone(server)
        }
      )
      return () => server.skills
    }
    const edit = async (markdown: string) => {
      const field = await screen.findByLabelText("Markdown instructions")
      await fireEvent.input(field, { target: { value: markdown } })
    }
    const saveSkills = () =>
      fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    const question = () =>
      screen.findByRole("dialog", { name: "Skills were changed elsewhere" })

    it("keeps both changes when they are to different skills", async () => {
      const saved = savedElsewhere([greeting, prep])
      show()
      await edit("Mine")
      await saveSkills()
      await screen.findByText(/^Saved\./)
      expect(saved()).toEqual([greeting, { ...prep, markdown: "Mine" }])
      await screen.findByRole("button", { name: "greeting-style" })
      // The open skill stays open, though it moved in the list.
      expect(
        screen.getByRole("button", { name: "meeting-prep" })
      ).toHaveAttribute("aria-pressed", "true")
      expect(screen.getByLabelText("Markdown instructions")).toHaveValue("Mine")
      expect(
        screen.getByLabelText("Required apps (comma separated)")
      ).toHaveValue("jira")
    })

    it("opens another skill when the open one was removed elsewhere", async () => {
      const saved = savedElsewhere([greeting])
      show()
      await fireEvent.click(
        await screen.findByRole("button", { name: "New skill" })
      )
      await edit("New")
      await fireEvent.click(
        screen.getByRole("button", { name: "meeting-prep" })
      )
      await saveSkills()
      await screen.findByText(/^Saved\./)
      expect(saved().map((skill) => skill.name)).toEqual([
        "greeting-style",
        "new-skill",
      ])
      await waitFor(() =>
        expect(screen.getByLabelText("Name")).toHaveValue("greeting-style")
      )
      expect(
        screen.getByLabelText("Required apps (comma separated)")
      ).toHaveValue("")
    })

    it("asks when the same skill changed, and saves nothing on Keep editing", async () => {
      const theirs = { ...prep, markdown: "Theirs" }
      const saved = savedElsewhere([theirs])
      show()
      await edit("Mine")
      await saveSkills()
      const dialog = await question()
      expect(dialog).toHaveTextContent("meeting-prep")
      await fireEvent.click(
        within(dialog).getByRole("button", { name: "Keep editing" })
      )
      const button = await screen.findByRole("button", { name: "Save skills" })
      await waitFor(() => expect(button).toBeEnabled())
      await waitFor(() => expect(button).toHaveFocus())
      expect(saved()).toEqual([theirs])
      expect(screen.getByLabelText("Markdown instructions")).toHaveValue("Mine")

      // It asks again: the change elsewhere is still not in this window.
      await saveSkills()
      await fireEvent.click(
        within(await question()).getByRole("button", {
          name: "Replace with mine",
        })
      )
      await screen.findByText(/^Saved\./)
      expect(saved()).toEqual([{ ...prep, markdown: "Mine" }])
    })

    it("says which changed skill is not in this window", async () => {
      savedElsewhere([{ ...prep, markdown: "Theirs" }])
      show()
      await fireEvent.click(
        await screen.findByRole("button", { name: "Remove skill" })
      )
      await saveSkills()
      expect(await question()).toHaveTextContent(
        "meeting-prep (not in your version)"
      )
    })

    it("keeps the draft when the newer skills can't be read", async () => {
      savedElsewhere([greeting, prep])
      mocks.api.mockRejectedValue(new Error("offline"))
      show()
      await edit("Mine")
      await saveSkills()
      await screen.findByText(/^Couldn't save skills\./)
      expect(mocks.save).toHaveBeenCalledTimes(1)
      expect(screen.getByLabelText("Markdown instructions")).toHaveValue("Mine")
    })

    it("stops after three refusals and keeps the draft", async () => {
      savedElsewhere([prep])
      mocks.save.mockImplementation(async () => {
        throw refused()
      })
      show()
      await edit("Mine")
      await saveSkills()
      await screen.findByText(
        "Couldn't save skills. Skills changed; reload before saving"
      )
      expect(mocks.save).toHaveBeenCalledTimes(3)
      expect(screen.getByLabelText("Markdown instructions")).toHaveValue("Mine")
    })
  })
  it("says in plain words that an import failed", async () => {
    mocks.imported.mockRejectedValue(new TypeError("Failed to fetch"))
    show()
    await fireEvent.input(await screen.findByLabelText("Or paste a skill"), {
      target: { value: "# Weekly review" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Import as draft" })
    )
    await screen.findByText(
      "Couldn't import this skill. Check your connection and try again."
    )
  })
  it("imports an editable draft without saving it", async () => {
    mocks.imported.mockResolvedValue({
      name: "weekly-review",
      description: "Review the week",
      markdown: "Review notes",
      requiredApps: [],
      enabled: true,
    })
    show()
    await fireEvent.input(await screen.findByLabelText("Or paste a skill"), {
      target: { value: "# Weekly review\nReview notes" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Import as draft" })
    )
    await screen.findByText(
      "Imported as a draft. Review it and save to add it to this agent."
    )
    expect(screen.getByLabelText("Name")).toHaveValue("weekly-review")
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("does not offer to discard a pending save and restores dismissal after failure", async () => {
    const pending = Promise.withResolvers<AgentSkillsView>()
    mocks.save.mockReturnValueOnce(pending.promise)
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, { target: { value: "Draft" } })
    const close = screen.getByRole("button", { name: /^Close$/ })
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
    expect.soft(close).toBeDisabled()
    const escape = () => fireEvent.keyDown(document, { key: "Escape" })
    await escape()
    await new Promise(requestAnimationFrame)
    expect.soft(screen.queryByText("Discard skill changes?")).toBeNull()
    expect(mocks.closed).not.toHaveBeenCalled()

    pending.reject(new TypeError("Failed to fetch"))
    await screen.findByText(
      "Couldn't save skills. Check your connection and try again."
    )
    expect(screen.queryByText(/Failed to fetch/)).toBeNull()
    expect(textarea).toHaveValue("Draft")
    await waitFor(() => expect(close).toBeEnabled())
    await escape()
    await waitFor(() =>
      expect(screen.getByText("Discard skill changes?")).toBeVisible()
    )
  })
  it("recovers from a stalled save and ignores its late completion after reopening", async () => {
    const pending = Promise.withResolvers<AgentSkillsView>()
    mocks.save.mockReturnValueOnce(pending.promise)
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, { target: { value: "Stalled draft" } })
    const close = screen.getByRole("button", { name: /^Close$/ })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
      await vi.advanceTimersByTimeAsync(1)
      expect(mocks.save).toHaveBeenCalledOnce()
      expect(close).toBeDisabled()
      await vi.advanceTimersByTimeAsync(30_000)
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() => expect(close).toBeEnabled())
    expect(mocks.save.mock.calls[0]![4].aborted).toBe(true)
    expect(textarea).toHaveValue("Stalled draft")
    expect(
      screen.getByText(/Couldn't confirm whether skills were saved/)
    ).toBeVisible()
    await fireEvent.click(close)
    await fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => expect(mocks.closed).toHaveBeenCalledOnce())
    cleanup()
    show()
    const fresh = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(fresh, { target: { value: "New draft" } })
    pending.resolve({ ...initial, revision: 8 })
    await pending.promise
    expect(fresh).toHaveValue("New draft")
    expect(
      screen.queryByText("Saved. Available to this agent in all its chats.")
    ).toBeNull()
    expect(mocks.save).toHaveBeenCalledOnce()
  })

  it("closes on account changes and ignores a save completing for the old account", async () => {
    const [user, setUser] = createSignal({ uid: "user-a" })
    mocks.user = user
    let complete: (view: AgentSkillsView) => void = () => {}
    mocks.save.mockImplementation(
      () =>
        new Promise<AgentSkillsView>((resolve) => {
          complete = resolve
        })
    )
    show()
    await fireEvent.input(
      await screen.findByLabelText("Markdown instructions"),
      {
        target: { value: "Pending" },
      }
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    setUser({ uid: "user-b" })
    await waitFor(() => expect(mocks.closed).toHaveBeenCalled())
    complete({ ...initial, revision: 8 })
    await Promise.resolve()
    expect(
      screen.queryByText("Saved. Available to this agent in all its chats.")
    ).not.toBeInTheDocument()
  })
})

it("opens Skills above the active agent editor and returns its drawer slot", async () => {
  const parent = createTopDrawerDialogSlot()
  parent.request()
  try {
    show(true)
    expect(await screen.findByRole("dialog", { name: /Skills/ })).toBeVisible()
    expect(parent.isActive()).toBe(false)
    cleanup()
    await waitFor(() => expect(parent.isActive()).toBe(true))
  } finally {
    parent.release()
  }
})
