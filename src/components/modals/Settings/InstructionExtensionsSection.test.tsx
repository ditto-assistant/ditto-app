import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { createStore } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { openInstructionScope } from "@/lib/settingsDeepLinks"
import InstructionExtensionsSection from "./InstructionExtensionsSection"

const mocks = vi.hoisted(() => ({
  queryOptions: null as any,
  save: vi.fn(),
  data: null as any,
  agents: [] as any[],
  scopeData: null as null | ((agentId: string) => any),
  uid: (): string => "u",
  version: (): number => 1,
  stamp: (): number => 1,
  openMemories: vi.fn(),
  dittoCodeInstructions: "",
  saveDittoCode: vi.fn(async () => undefined),
  requestSettings: vi.fn(),
}))
vi.mock("@/hooks/useDittoCodeSettings", () => ({
  useDittoCodeSettings: () => ({
    get customInstructions() {
      return mocks.dittoCodeInstructions
    },
    isPending: false,
    save: mocks.saveDittoCode,
  }),
}))
vi.mock("@/hooks/useHomeScreen", async (original) => ({
  ...(await original<object>()),
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMemories: mocks.openMemories }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: mocks.uid() }),
    accountScopedStateVersion: () => mocks.version(),
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    isRefetchError: false,
    data: { agents: mocks.agents },
    refetch: vi.fn(),
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: any) => {
    mocks.queryOptions = options
    return {
      get data() {
        return mocks.scopeData
          ? mocks.scopeData(options.queryKey()[1])
          : mocks.data
      },
      isPending: false,
      isError: false,
      get dataUpdatedAt() {
        return mocks.stamp()
      },
      status: "success",
      refetch: vi.fn(),
    }
  },
}))
vi.mock("@/api/instructionExtensions", async (original) => ({
  ...(await original<object>()),
  saveInstructionExtensions: (...args: unknown[]) => mocks.save(...args),
}))
const initial = () => ({
  scope: { userId: "u" },
  revision: 1,
  eligible: true,
  status: "pending",
  nextSyncAt: new Date().toISOString(),
  effective: [],
  effectivePrompt: "",
  settings: {
    enabled: true,
    syncEnabled: true,
    cadence: "weekly",
    extensions: [
      {
        key: "custom.test",
        title: "Style",
        text: "Keep it clear",
        enabled: true,
        origin: "user",
        updatedAt: new Date().toISOString(),
        evidence: [],
      },
    ],
  },
})
const mount = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <InstructionExtensionsSection />
    </QueryClientProvider>
  ))
const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(element)
  flush()
}
beforeEach(() => {
  localStorage.clear()
  mocks.save.mockReset()
  mocks.saveDittoCode.mockClear()
  mocks.dittoCodeInstructions = ""
  mocks.scopeData = null
  mocks.agents = []
  mocks.uid = () => "u"
  mocks.version = () => 1
  mocks.stamp = () => 1
  const [data] = createStore(initial())
  mocks.data = data
})
afterEach(cleanup)
it("ignores held Enter on instruction disclosures without changing other keys", async () => {
  mount()
  const summary = await screen.findByText("Learn preferences from memories", {
    selector: "summary",
  })
  expect(fireEvent.keyDown(summary, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(summary, { key: "Enter", repeat: true })).toBe(false)
  expect(
    fireEvent.keyDown(summary, { key: "Enter", repeat: true, keyCode: 229 })
  ).toBe(true)
  expect(fireEvent.keyDown(summary, { key: " ", repeat: true })).toBe(true)
})
it("hydrates proxied query data and restores unsaved edits after remount", async () => {
  const view = mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  expect(input).toHaveValue("Keep it clear")
  fireEvent.input(input, { target: { value: "Keep this unsaved draft" } })
  flush()
  expect(
    JSON.parse(localStorage.getItem("ditto:instruction-draft:u:")!).settings
      .extensions[0].text
  ).toBe("Keep this unsaved draft")
  view.unmount()
  mount()
  expect(await screen.findByRole("textbox", { name: "Style" })).toHaveValue(
    "Keep this unsaved draft"
  )
})
it("keeps edits made while save is in flight and advances their revision", async () => {
  let finish!: (value: any) => void
  mocks.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "First edit" } })
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.save.mock.calls[0][3].uid).toBe("u")
  fireEvent.input(input, { target: { value: "Newer edit" } })
  flush()
  const saved = initial()
  saved.revision = 2
  saved.settings.extensions[0].text = "First edit"
  finish({ ok: saved })
  await screen.findByText("Saved. You have newer unsaved changes.")
  expect(input).toHaveValue("Newer edit")
  const draft = JSON.parse(localStorage.getItem("ditto:instruction-draft:u:")!)
  expect(draft.revision).toBe(2)
  expect(draft.settings.extensions[0].text).toBe("Newer edit")
})

it("hydrates delayed data and hides the previous account while the next loads", async () => {
  const [uid, setUid] = createSignal("u")
  const [stamp, setStamp] = createSignal(0)
  mocks.uid = uid
  mocks.stamp = stamp
  mocks.data = null
  mount()
  expect(screen.queryByRole("textbox", { name: "Style" })).toBeNull()
  mocks.data = initial()
  setStamp(1)
  flush()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "Private account draft" } })
  flush()
  setUid("other")
  flush()
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Style" })).toBeNull()
  )
  // Hidden from the next account, and still there for its own.
  expect(localStorage.getItem("ditto:instruction-draft:u:")).toContain(
    "Private account draft"
  )
  const other = initial()
  other.scope.userId = "other"
  other.settings.extensions[0].text = "Other account"
  mocks.data = other
  setStamp(2)
  flush()
  expect(await screen.findByRole("textbox", { name: "Style" })).toHaveValue(
    "Other account"
  )
})

it("rehydrates after account state reset without waiting for a new query timestamp", async () => {
  const [version, setVersion] = createSignal(1)
  mocks.version = version
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  setVersion(2)
  flush()
  expect(await screen.findByRole("textbox", { name: "Style" })).toHaveValue(
    "Keep it clear"
  )
})

it("preserves a saved draft while Firebase restores the principal after reload", async () => {
  const restored = initial()
  restored.settings.extensions[0].text = "Unsaved before reload"
  localStorage.setItem("ditto:instruction-draft:u:", JSON.stringify(restored))
  const [uid, setUid] = createSignal("")
  mocks.uid = uid
  mount()
  expect(localStorage.getItem("ditto:instruction-draft:u:")).not.toBeNull()
  expect(screen.queryByRole("textbox", { name: "Style" })).toBeNull()
  setUid("u")
  flush()
  expect(await screen.findByRole("textbox", { name: "Style" })).toHaveValue(
    "Unsaved before reload"
  )
})

it("restores an agent draft when selecting an already cached scope", async () => {
  const account = initial()
  const agent = { ...initial(), scope: { userId: "u", agentId: "main" } }
  const draft = JSON.parse(JSON.stringify(agent))
  draft.settings.extensions[0].text = "Cached agent draft"
  localStorage.setItem("ditto:instruction-draft:u:main", JSON.stringify(draft))
  mocks.scopeData = (scope) => (scope === "main" ? agent : account)
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  const scopeTrigger = screen.getByRole("button", {
    name: "Apply to Your account",
  })
  press(scopeTrigger)
  const mainAgent = await screen.findByRole("option", {
    name: "Ditto",
  })
  press(mainAgent)
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Style" })).toHaveValue(
      "Cached agent draft"
    )
  )
})

it("saves a named user-defined preference topic without rewriting its instruction", async () => {
  mount()
  fireEvent.click(screen.getByText("Topic maintenance and sources"))
  flush()
  fireEvent.input(screen.getByLabelText("Extension name"), {
    target: { value: "Recipe style" },
  })
  flush()
  fireEvent.input(screen.getByLabelText("Keep a topic in sync (optional)"), {
    target: { value: "Recipe measurements and formatting" },
  })
  flush()
  const maintainTrigger = await screen.findByRole("button", {
    name: "Maintain as (Recipe style) Background context",
  })
  press(maintainTrigger)
  const preferenceOption = await screen.findByRole("menuitemradio", {
    name: "Response preferences",
  })
  press(preferenceOption)
  mocks.save.mockImplementation(async (_url, settings) => ({
    ok: { ...initial(), revision: 2, settings },
  }))
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  expect(mocks.save.mock.calls[0][1].extensions[0]).toMatchObject({
    title: "Recipe style",
    text: "Keep it clear",
    syncKind: "preference",
    syncQuery: "Recipe measurements and formatting",
  })
})

it("gives instructions with the same title unique control names", async () => {
  const data = initial()
  data.settings.extensions = [
    { title: "", key: "custom.untitled" },
    { title: "Custom instruction", key: "custom.added" },
  ].map((entry) => ({
    ...data.settings.extensions[0],
    ...entry,
    syncQuery: "Family projects",
  }))
  mocks.data = data
  mount()
  for (const n of [1, 2]) {
    expect(
      await screen.findByRole("switch", {
        name: `Enable Custom instruction ${n}`,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("textbox", { name: `Custom instruction ${n}` })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: `Maintain as (Custom instruction ${n}) Background context`,
      })
    ).toBeInTheDocument()
  }
})

it("numbers instructions added with the default title", async () => {
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  const add = screen.getByRole("button", { name: "Add instruction" })
  fireEvent.click(add)
  flush()
  fireEvent.click(add)
  flush()
  const added = await screen.findAllByRole("switch", {
    name: /^Enable Custom instruction/,
  })
  expect(added.map((element) => element.getAttribute("aria-label"))).toEqual([
    "Enable Custom instruction 2",
    "Enable Custom instruction 3",
  ])
  expect(screen.getByRole("textbox", { name: "Style" })).toBeInTheDocument()
})

// DITTO-2123: response style sits beside custom instructions, per scope.
it("saves response style choices as explicit preferences for this scope", async () => {
  mount()
  expect(screen.getByRole("group", { name: "Response style" })).toBeVisible()
  press(await screen.findByRole("button", { name: /^Response length/ }))
  press(await screen.findByRole("menuitemradio", { name: "Concise" }))
  press(await screen.findByRole("button", { name: /^Emoji/ }))
  press(await screen.findByRole("menuitemradio", { name: "No emoji" }))
  // Style entries are controls, not free-form instructions.
  expect(
    screen.queryByLabelText("Response length", { selector: "textarea" })
  ).toBeNull()
  expect(screen.getAllByLabelText("Extension name")).toHaveLength(1)
  mocks.save.mockImplementation(async (_url, settings) => ({
    ok: { ...initial(), revision: 2, settings },
  }))
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const [url, settings] = mocks.save.mock.calls[0]
  expect(url).toBe("/api/v5/instruction-extensions")
  expect(settings.extensions).toEqual([
    expect.objectContaining({ key: "custom.test", text: "Keep it clear" }),
    expect.objectContaining({
      key: "writing.length",
      title: "Response length",
      text: "Prefer concise answers.",
      enabled: true,
      origin: "user",
    }),
    expect.objectContaining({
      key: "writing.emoji",
      text: "Do not use emoji.",
      enabled: true,
    }),
  ])
})

it("resets a style choice to Default by removing it from the scope", async () => {
  const withTone = initial()
  withTone.settings.extensions.push({
    key: "writing.tone",
    title: "Tone",
    text: "Prefer a formal tone.",
    enabled: true,
    origin: "user",
    updatedAt: new Date().toISOString(),
    evidence: [],
  })
  const [data] = createStore(withTone)
  mocks.data = data
  mount()
  const tone = await screen.findByRole("button", { name: /^Tone/ })
  expect(tone).toHaveTextContent("Formal")
  press(tone)
  press(await screen.findByRole("menuitemradio", { name: "Default" }))
  mocks.save.mockImplementation(async (_url, settings) => ({
    ok: { ...initial(), revision: 2, settings },
  }))
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  expect(
    mocks.save.mock.calls[0][1].extensions.map((e: { key: string }) => e.key)
  ).toEqual(["custom.test"])
})

it("links to what Ditto knows about you instead of duplicating it", () => {
  mount()
  fireEvent.click(
    screen.getByRole("button", { name: "What Ditto knows about you" })
  )
  expect(mocks.openMemories).toHaveBeenCalledWith("facts")
})

it("lets one agent override a style choice and saves it to that agent", async () => {
  const account = initial()
  const agent = { ...initial(), scope: { userId: "u", agentId: "main" } }
  mocks.scopeData = (scope) => (scope === "main" ? agent : account)
  mount()
  press(await screen.findByRole("button", { name: /^Apply to/ }))
  press(await screen.findByRole("option", { name: "Ditto" }))
  const tone = await screen.findByRole("button", { name: /^Tone/ })
  await waitFor(() => expect(tone).toHaveTextContent("Default (account)"))
  expect(
    screen.getByText(/Default uses your account's choice/)
  ).toBeInTheDocument()
  press(tone)
  press(await screen.findByRole("menuitemradio", { name: "Warm" }))
  mocks.save.mockImplementation(async (_url, settings) => ({
    ok: { ...agent, revision: 2, settings },
  }))
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const [url, settings] = mocks.save.mock.calls[0]
  expect(url).toContain("/api/v5/chat-agents/main/instruction-extensions")
  expect(settings.extensions).toContainEqual(
    expect.objectContaining({
      key: "writing.tone",
      text: "Prefer a warm, friendly tone.",
    })
  )
})

it("numbers same-titled instructions by visible rows, not style entries", async () => {
  const withStyle = initial()
  withStyle.settings.extensions.unshift({
    key: "writing.length",
    title: "Response length",
    text: "Prefer concise answers.",
    enabled: true,
    origin: "user",
    updatedAt: new Date().toISOString(),
    evidence: [],
  })
  const [data] = createStore(withStyle)
  mocks.data = data
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  const add = screen.getByRole("button", { name: "Add instruction" })
  fireEvent.click(add)
  flush()
  fireEvent.click(add)
  flush()
  const added = await screen.findAllByRole("switch", {
    name: /^Enable Custom instruction/,
  })
  expect(added.map((element) => element.getAttribute("aria-label"))).toEqual([
    "Enable Custom instruction 2",
    "Enable Custom instruction 3",
  ])
})

it("shows custom text under a style key as an editable instruction", async () => {
  const withCustom = initial()
  withCustom.settings.extensions.push({
    key: "writing.tone",
    title: "Tone",
    text: "Talk like a pirate.",
    enabled: true,
    origin: "user",
    updatedAt: new Date().toISOString(),
    evidence: [],
  })
  const [data] = createStore(withCustom)
  mocks.data = data
  mount()
  expect(
    await screen.findByRole("button", { name: /^Tone/ })
  ).toHaveTextContent("Custom text")
  expect(screen.getByDisplayValue("Talk like a pirate.")).toBeInTheDocument()
})

it("lets a style already at the 16-entry cap change", async () => {
  const full = initial()
  for (let i = 1; i < 15; i += 1)
    full.settings.extensions.push({
      ...full.settings.extensions[0],
      key: `custom.${i}`,
    })
  full.settings.extensions.push({
    key: "writing.emoji",
    title: "Emoji",
    text: "Do not use emoji.",
    enabled: true,
    origin: "user",
    updatedAt: new Date().toISOString(),
    evidence: [],
  })
  expect(full.settings.extensions).toHaveLength(16)
  const [data] = createStore(full)
  mocks.data = data
  mount()
  expect(await screen.findByRole("button", { name: /^Emoji/ })).toBeEnabled()
  expect(screen.getByRole("button", { name: /^Tone/ })).toBeDisabled()
})
// DITTO-2124: Ditto Code's instructions are a scope here, editing the same
// saved preference the Ditto Code page used, so existing values still apply.
it("edits Ditto Code's saved instructions as a scope", async () => {
  mocks.dittoCodeInstructions = "Prefer pnpm."
  mount()
  press(await screen.findByRole("button", { name: /^Apply to/ }))
  press(await screen.findByRole("option", { name: "Ditto Code" }))
  const editor = await screen.findByRole("textbox", {
    name: "Ditto Code instructions",
  })
  expect(editor).toHaveValue("Prefer pnpm.")
  // It is not an instruction-extension scope.
  expect(screen.queryByRole("group", { name: "Response style" })).toBeNull()
  fireEvent.input(editor, { target: { value: "Prefer pnpm. Always test." } })
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() =>
    expect(mocks.saveDittoCode).toHaveBeenCalledWith({
      customInstructions: "Prefer pnpm. Always test.",
    })
  )
  expect(mocks.save).not.toHaveBeenCalled()
})

it("opens on the scope another page asked for", async () => {
  mocks.dittoCodeInstructions = "Prefer pnpm."
  const { openInstructionScope } = await import("@/lib/settingsDeepLinks")
  openInstructionScope("scope:ditto-code")
  mount()
  expect(
    await screen.findByRole("textbox", { name: "Ditto Code instructions" })
  ).toHaveValue("Prefer pnpm.")
  // The request is used once.
  cleanup()
  mount()
  expect(
    screen.queryByRole("textbox", { name: "Ditto Code instructions" })
  ).toBeNull()
})

it("holds the scope while Ditto Code's instructions have unsaved changes", async () => {
  mocks.dittoCodeInstructions = "Prefer pnpm."
  mount()
  press(await screen.findByRole("button", { name: /^Apply to/ }))
  press(await screen.findByRole("option", { name: "Ditto Code" }))
  const editor = await screen.findByRole("textbox", {
    name: "Ditto Code instructions",
  })
  fireEvent.input(editor, { target: { value: "Prefer bun." } })
  flush()
  expect(screen.getByRole("button", { name: /^Apply to/ })).toBeDisabled()
  // Typing during the save is kept, and the scope stays held for it.
  let finish!: () => void
  mocks.saveDittoCode.mockImplementationOnce(
    () => new Promise<undefined>((done) => (finish = () => done(undefined)))
  )
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  fireEvent.input(editor, { target: { value: "Prefer bun. Test first." } })
  flush()
  finish()
  await waitFor(() => expect(mocks.saveDittoCode).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 0))
  flush()
  expect(editor).toHaveValue("Prefer bun. Test first.")
  expect(screen.getByRole("button", { name: /^Apply to/ })).toBeDisabled()
})

it("drops a Ditto Code draft when the signed-in account changes", async () => {
  const [uid, setUid] = createSignal("u")
  mocks.uid = uid
  mocks.dittoCodeInstructions = "Prefer pnpm."
  mount()
  press(await screen.findByRole("button", { name: /^Apply to/ }))
  press(await screen.findByRole("option", { name: "Ditto Code" }))
  const editor = await screen.findByRole("textbox", {
    name: "Ditto Code instructions",
  })
  fireEvent.input(editor, { target: { value: "Account A's draft" } })
  flush()
  mocks.dittoCodeInstructions = "Account B's saved text"
  setUid("b")
  flush()
  await waitFor(() =>
    expect(
      screen.queryByRole("textbox", { name: "Ditto Code instructions" })
    ).not.toHaveValue("Account A's draft")
  )
})

it("shows the last check's reason and next check from the learning workflow", async () => {
  const at = "2026-11-28T09:00:00Z"
  mocks.data = {
    ...initial(),
    status: "abstained",
    learning: {
      state: "scheduled",
      nextCheckAt: "2026-11-29T09:00:00Z",
      lastRun: { at, outcome: "abstained", reason: "no_evidence" },
      sources: 0,
    },
  }
  mount()
  const status = await screen.findByTestId("instruction-learning-status")
  expect(status).toHaveAttribute("role", "status")
  expect(status).toHaveTextContent(
    `Last check (${new Date(at).toLocaleString()}): nothing saved. Ditto found no direct preference in your recent memories.`
  )
  expect(status).toHaveTextContent(
    `Next check: ${new Date("2026-11-29T09:00:00Z").toLocaleString()}.`
  )
  expect(status).not.toHaveTextContent("Abstained")
  // The switch is described by the status it controls.
  expect(
    screen.getByRole("switch", { name: "Learn preferences from memories" })
  ).toHaveAttribute("aria-describedby", "instruction-learning-status")
})

it("shows a paused workflow, carried over from an archived keeper, with no next date", async () => {
  const paused = initial()
  paused.settings.syncEnabled = false
  mocks.data = {
    ...paused,
    status: "disabled",
    learning: {
      state: "paused",
      pausedBy: "learning_off",
      nextCheckAt: null,
      lastRun: null,
      sources: 0,
    },
  }
  mount()
  const status = await screen.findByTestId("instruction-learning-status")
  expect(status).toHaveTextContent("No check has run yet.")
  expect(status).toHaveTextContent(
    "Paused. Turn on Learn preferences from memories and save to resume."
  )
  expect(status).not.toHaveTextContent("Next check:")
  expect(
    screen.getByRole("switch", { name: "Learn preferences from memories" })
  ).not.toBeChecked()
})

it("names learned sources after a completed check", async () => {
  mocks.data = {
    ...initial(),
    learning: {
      state: "scheduled",
      nextCheckAt: "2026-12-05T09:00:00Z",
      lastRun: { at: "2026-11-28T09:00:00Z", outcome: "completed" },
      sources: 1,
    },
  }
  mount()
  expect(
    await screen.findByTestId("instruction-learning-status")
  ).toHaveTextContent("Learned preferences in use come from 1 memory.")
})

it("keeps the older status line when the backend sends no learning field", async () => {
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  expect(screen.queryByTestId("instruction-learning-status")).toBeNull()
  const line = screen.getByText(/Sync: pending\. Next check:/)
  // Announced like the newer status region.
  expect(line).toHaveAttribute("role", "status")
  expect(line).toHaveAttribute("id", "instruction-learning-status")
})

it("says Main Ditto owns the account workflow across personal agents", async () => {
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  expect(
    screen.getByText(/Main Ditto checks your memories on a schedule/)
  ).toHaveTextContent("This applies across your personal agents")
})

it("tells an agent scope its account pauses it when its own switch is on", async () => {
  mocks.scopeData = (agentId: string) => ({
    ...initial(),
    scope: { userId: "u", agentId },
    status: "pending",
    learning: {
      state: "paused",
      pausedBy: "account_learning_off",
      nextCheckAt: null,
      lastRun: null,
      sources: 0,
    },
  })
  openInstructionScope("main")
  mount()
  const status = await screen.findByTestId("instruction-learning-status")
  expect(status).toHaveTextContent("Paused by Your account")
  expect(status).not.toHaveTextContent(
    "Turn on Learn preferences from memories"
  )
  // The agent's own switch is on; the copy points at Your account instead.
  expect(
    screen.getByRole("switch", { name: "Learn preferences from memories" })
  ).toBeChecked()
  expect(
    screen.getByText(
      /Main Ditto learns preferences from the conversations here/
    )
  ).toHaveTextContent("Pausing learning on Your account pauses it here too")
})

it("revalidates the saved status on every open instead of trusting the persisted cache", () => {
  mount()
  // The global default (minutes) would keep a reload on the cached,
  // pre-worker view; this query alone opts out, without focus refetching.
  expect(mocks.queryOptions.staleTime).toBe(0)
  expect(mocks.queryOptions.refetchOnWindowFocus).toBe(false)
  expect(mocks.queryOptions.retry).toBe(false)
})

it("shows the worker's new result when revalidation lands on a clean form", async () => {
  const [stamp, setStamp] = createSignal(1)
  mocks.stamp = stamp
  // Cached before the worker ran.
  mocks.data = {
    ...initial(),
    learning: {
      state: "scheduled",
      nextCheckAt: "2026-11-29T21:00:00Z",
      lastRun: null,
      sources: 0,
    },
  }
  mount()
  const status = await screen.findByTestId("instruction-learning-status")
  expect(status).toHaveTextContent("No check has run yet.")
  // The refetch on open returns the run the worker just saved.
  mocks.data = {
    ...initial(),
    revision: 2,
    learning: {
      state: "scheduled",
      nextCheckAt: "2026-11-30T21:46:54Z",
      lastRun: {
        at: "2026-11-29T21:46:54Z",
        outcome: "abstained",
        reason: "no_evidence",
      },
      sources: 0,
    },
  }
  setStamp(2)
  flush()
  await waitFor(() =>
    expect(screen.getByTestId("instruction-learning-status")).toHaveTextContent(
      "Ditto found no direct preference in your recent memories."
    )
  )
  expect(
    screen.getByTestId("instruction-learning-status")
  ).not.toHaveTextContent("No check has run yet.")
})

it("keeps a restored unsaved draft when revalidation lands", async () => {
  const [stamp, setStamp] = createSignal(1)
  mocks.stamp = stamp
  const draft = initial()
  draft.settings.extensions[0].text = "My unsaved draft"
  localStorage.setItem("ditto:instruction-draft:u:", JSON.stringify(draft))
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  expect(input).toHaveValue("My unsaved draft")
  const fresh = initial()
  fresh.revision = 2
  fresh.settings.extensions[0].text = "Server text after the worker ran"
  mocks.data = fresh
  setStamp(2)
  flush()
  await Promise.resolve()
  expect(screen.getByRole("textbox", { name: "Style" })).toHaveValue(
    "My unsaved draft"
  )
  expect(
    JSON.parse(localStorage.getItem("ditto:instruction-draft:u:")!).settings
      .extensions[0].text
  ).toBe("My unsaved draft")
})

it("ignores a revalidation that started before a save and lands after it", async () => {
  const [stamp, setStamp] = createSignal(1)
  mocks.stamp = stamp
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "Saved edit" } })
  flush()
  const saved = initial()
  saved.revision = 2
  saved.settings.extensions[0].text = "Saved edit"
  mocks.save.mockResolvedValue({ ok: saved })
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await screen.findByText("Saved. Your next message uses these instructions.")
  // The fetch begun before the save returns now: revision 1, old text.
  const late = initial()
  late.settings.extensions[0].text = "Keep it clear"
  mocks.data = late
  setStamp(2)
  flush()
  await Promise.resolve()
  expect(screen.getByRole("textbox", { name: "Style" })).toHaveValue(
    "Saved edit"
  )
  // A genuinely newer view, such as the worker's next run, still lands.
  const worker = initial()
  worker.revision = 3
  worker.settings.extensions[0].text = "Saved edit"
  mocks.data = {
    ...worker,
    learning: {
      state: "scheduled",
      nextCheckAt: "2026-11-30T21:46:54Z",
      lastRun: {
        at: "2026-11-29T21:46:54Z",
        outcome: "abstained",
        reason: "no_evidence",
      },
      sources: 0,
    },
  }
  setStamp(3)
  flush()
  await waitFor(() =>
    expect(screen.getByTestId("instruction-learning-status")).toHaveTextContent(
      "Ditto found no direct preference"
    )
  )
  // The next save sends the newest revision, so it does not conflict.
  fireEvent.input(screen.getByRole("textbox", { name: "Style" }), {
    target: { value: "Another edit" },
  })
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
  expect(mocks.save.mock.calls[1][2]).toBe(3)
})

it("loads another scope even when its revision is lower than the current one", async () => {
  const account = initial()
  account.revision = 9
  const agent = { ...initial(), scope: { userId: "u", agentId: "main" } }
  agent.settings.extensions[0].text = "Agent instruction"
  mocks.scopeData = (scope) => (scope === "main" ? agent : account)
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  press(await screen.findByRole("button", { name: /^Apply to/ }))
  press(await screen.findByRole("option", { name: "Ditto" }))
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Style" })).toHaveValue(
      "Agent instruction"
    )
  )
})

it("summarizes a profile and preserves the exact instruction when disabled", async () => {
  const text =
    '{"big-five":{"dimensionScores":{"o":{"name":"Openness","level":"High","score":3.75}}},"mbti":{"personalityType":"ISTJ"},"disc":"Steady"}'
  const data = initial()
  Object.assign(data.settings.extensions[0], {
    key: "personality",
    origin: "personality",
    title: "Profile",
    text,
  })
  mocks.data = data
  mocks.save.mockImplementation(() => new Promise(() => {}))
  mount()
  expect(await screen.findByText("High · 3.75")).toBeVisible()
  expect(screen.getByText("ISTJ")).toBeVisible()
  expect(screen.getByText("Steady")).toBeVisible()
  const editor = screen.getByLabelText("Profile", { selector: "textarea" })
  expect(editor).not.toBeVisible()
  press(screen.getByRole("switch", { name: "Enable Profile" }))
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.save.mock.calls[0][1].extensions[0]).toMatchObject({
    enabled: false,
    text,
  })
})

it("keeps a disabled user-owned profile readable and editable", async () => {
  const data = initial()
  Object.assign(data.settings.extensions[0], {
    key: "personality",
    enabled: false,
    title: "Profile",
    text: JSON.stringify({
      disc: {
        primaryStyle: { name: "Dominance" },
        secondaryStyle: { name: "Influence" },
      },
    }),
  })
  mocks.data = data
  mocks.save.mockImplementation(() => new Promise(() => {}))
  mount()
  expect(await screen.findByText("Dominance")).toBeVisible()
  expect(screen.getByText("Influence")).toBeVisible()
  press(screen.getByRole("switch", { name: "Enable Profile" }))
  fireEvent.click(screen.getByText("Edit profile instruction"))
  const editor = screen.getByRole("textbox", { name: "Profile" })
  fireEvent.input(editor, { target: { value: "Keep answers short" } })
  flush()
  expect(editor).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.save.mock.calls[0][1].extensions[0]).toMatchObject({
    enabled: true,
    text: "Keep answers short",
  })
})

it("does not imply scores when the server only sends a Big Five heading", async () => {
  const data = initial()
  Object.assign(data.settings.extensions[0], {
    key: "personality",
    text: JSON.stringify({
      "big-five": "Your Big Five personality profile:",
      mbti: "ISTJ",
    }),
  })
  mocks.data = data
  mount()
  expect(
    await screen.findByText("Scores weren’t included in this instruction.")
  ).toBeVisible()
  expect(screen.getByText("ISTJ")).toBeVisible()
})

// DITTO-3244: an account can have hundreds of targets, several with one name.
const chatRow = (index: number, extra: object = {}) => ({
  id: `external:telegram-${index}`,
  kind: "connector",
  name: `Chat ${index}`,
  mainThreadId: `external:telegram-${index}`,
  kgId: "",
  metadata: { provider: "telegram", connector: "Telegram" },
  connections: [],
  createdAt: new Date(2026, 0, 5),
  ...extra,
})

it("finds one of two same-name targets in a long list and saves only that one", async () => {
  mocks.agents = [
    ...Array.from({ length: 210 }, (_, index) => chatRow(index)),
    chatRow(900, { name: "Design" }),
    chatRow(901, {
      name: "Design",
      metadata: { provider: "discord", connector: "Discord" },
    }),
  ]
  mocks.scopeData = (scope) => ({
    ...initial(),
    scope: scope ? { userId: "u", agentId: scope } : { userId: "u" },
  })
  mount()
  press(await screen.findByRole("button", { name: "Apply to Your account" }))
  const search = await screen.findByRole("combobox")
  expect(screen.getAllByRole("option")).toHaveLength(215)
  fireEvent.input(search, { target: { value: "design" } })
  flush()
  expect(
    screen.getAllByRole("option").map((row) => row.getAttribute("aria-label"))
  ).toEqual(["Design, Telegram", "Design, Discord"])
  fireEvent.keyDown(search, { key: "ArrowDown" })
  flush()
  expect(search.getAttribute("aria-activedescendant")).toBe(
    screen.getByRole("option", { name: "Design, Discord" }).id
  )
  fireEvent.keyDown(search, { key: "Enter" })
  flush()
  const trigger = await screen.findByRole("button", {
    name: "Apply to Design, Discord",
  })
  expect(trigger).toHaveFocus()
  await screen.findByText(/applies to this conversation only/)

  mocks.save.mockImplementation(async (_url, settings) => ({
    ok: { ...initial(), revision: 2, settings },
  }))
  fireEvent.input(await screen.findByRole("textbox", { name: "Style" }), {
    target: { value: "Only here" },
  })
  flush()
  expect(trigger).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  expect(mocks.save.mock.calls[0][0]).toContain(
    encodeURIComponent("external:telegram-901")
  )

  await waitFor(() => expect(trigger).toBeEnabled())
  press(trigger)
  await screen.findByRole("combobox")
  expect(
    screen
      .getAllByRole("option", { selected: true })
      .map((row) => row.getAttribute("data-scope-id"))
  ).toEqual(["external:telegram-901"])
})

// DITTO-4331: these buttons remove themselves or their row, so focus must move
// to something that stays on the page.
const activate = (element: HTMLElement) => {
  element.focus()
  fireEvent.click(element)
  flush()
}

it("moves focus into a new instruction", async () => {
  mount()
  activate(await screen.findByRole("button", { name: "Add instruction" }))
  expect(document.activeElement).toBe(
    screen.getByRole("textbox", { name: "Custom instruction" })
  )
})

it("keeps focus on the page when changes are discarded", async () => {
  mount()
  const add = await screen.findByRole("button", { name: "Add instruction" })
  activate(add)
  activate(screen.getByRole("button", { name: "Discard changes" }))
  expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull()
  expect(document.activeElement).toBe(add)
})

it("focuses the page heading on discard when Add instruction is at its cap", async () => {
  const full = initial()
  for (let i = 1; i < 15; i += 1)
    full.settings.extensions.push({
      ...full.settings.extensions[0],
      key: `custom.${i}`,
    })
  const [data] = createStore(full)
  mocks.data = data
  mount()
  const add = await screen.findByRole("button", { name: "Add instruction" })
  activate(add)
  expect(add).toBeDisabled()
  activate(screen.getByRole("button", { name: "Discard changes" }))
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Instructions and style" })
  )
})

it("moves focus to the neighbouring instruction, then to Add, on remove", async () => {
  const several = initial()
  several.settings.extensions = ["First", "Second", "Third"].map((title) => ({
    ...several.settings.extensions[0],
    key: `custom.${title}`,
    title,
  }))
  const [data] = createStore(several)
  mocks.data = data
  mount()
  const removeAt = async (index: number) =>
    activate(
      (await screen.findAllByRole("button", { name: "Remove instruction" }))[
        index
      ]
    )
  await removeAt(1)
  expect(document.activeElement).toBe(
    screen.getByRole("switch", { name: "Enable Third" })
  )
  await removeAt(1)
  expect(document.activeElement).toBe(
    screen.getByRole("switch", { name: "Enable First" })
  )
  await removeAt(0)
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Add instruction" })
  )
})

it("returns focus to Ditto Code's field when its changes are discarded", async () => {
  mocks.dittoCodeInstructions = "Prefer pnpm."
  openInstructionScope("scope:ditto-code")
  mount()
  const editor = await screen.findByRole("textbox", {
    name: "Ditto Code instructions",
  })
  fireEvent.input(editor, { target: { value: "Prefer bun." } })
  flush()
  activate(screen.getByRole("button", { name: "Discard changes" }))
  expect(editor).toHaveValue("Prefer pnpm.")
  expect(document.activeElement).toBe(editor)
})

const expectAtRest = () => {
  expect(
    screen.getByRole("button", { name: "Save instructions" })
  ).toBeDisabled()
  expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull()
  expect(screen.getByRole("button", { name: /^Apply to/ })).toBeEnabled()
  expect(localStorage.getItem("ditto:instruction-draft:u:")).toBeNull()
}
const expectUnsaved = () => {
  expect(
    screen.getByRole("button", { name: "Save instructions" })
  ).toBeEnabled()
  expect(screen.getByRole("button", { name: "Discard changes" })).toBeVisible()
  expect(screen.getByRole("button", { name: /^Apply to/ })).toBeDisabled()
  expect(localStorage.getItem("ditto:instruction-draft:u:")).not.toBeNull()
}

it("is back at rest after adding and removing an instruction (DITTO-4380)", async () => {
  mount()
  activate(await screen.findByRole("button", { name: "Add instruction" }))
  expectUnsaved()
  activate(screen.getAllByRole("button", { name: "Remove instruction" })[1])
  expectAtRest()
  // Focus still goes to the neighbour (DITTO-4331).
  expect(screen.getByRole("switch", { name: "Enable Style" })).toHaveFocus()
  // Removing a saved instruction is a change.
  activate(screen.getByRole("button", { name: "Remove instruction" }))
  expectUnsaved()
})

it("is back at rest when text and a style choice are put back", async () => {
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "Something else" } })
  flush()
  expectUnsaved()
  fireEvent.input(input, { target: { value: "Keep it clear" } })
  flush()
  expectAtRest()
  press(screen.getByRole("button", { name: "Tone Default" }))
  press(await screen.findByRole("menuitemradio", { name: "Warm" }))
  expectUnsaved()
  press(screen.getByRole("button", { name: "Tone Warm" }))
  press(await screen.findByRole("menuitemradio", { name: "Default" }))
  expectAtRest()
})

it("does not restore a stored draft that matches the server", async () => {
  localStorage.setItem("ditto:instruction-draft:u:", JSON.stringify(initial()))
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  expectAtRest()
})

it("compares later edits with what was saved last", async () => {
  const saved = initial()
  saved.revision = 2
  saved.settings.extensions[0].text = "Saved edit"
  mocks.save.mockResolvedValue({ ok: saved })
  mount()
  const type = (value: string) => {
    fireEvent.input(screen.getByRole("textbox", { name: "Style" }), {
      target: { value },
    })
    flush()
  }
  await screen.findByRole("textbox", { name: "Style" })
  type("Saved edit")
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await screen.findByText("Saved. Your next message uses these instructions.")
  type("Keep it clear")
  expectUnsaved()
  type("Saved edit")
  expectAtRest()
})

it("keeps an edit undone during a save, which the save is about to replace", async () => {
  const saved = initial()
  saved.revision = 2
  saved.settings.extensions[0].text = "Sent"
  let finish!: (value: unknown) => void
  mocks.save.mockImplementation(
    () => new Promise((resolve) => (finish = resolve))
  )
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "Sent" } })
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  flush()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  fireEvent.input(input, { target: { value: "Keep it clear" } })
  flush()
  finish({ ok: saved })
  await screen.findByText("Saved. You have newer unsaved changes.")
  expectUnsaved()
  expect(screen.getByRole("textbox", { name: "Style" })).toHaveValue(
    "Keep it clear"
  )
})

it("stays unsaved when a newer revision arrived during the edits", async () => {
  const [stamp, setStamp] = createSignal(1)
  mocks.stamp = stamp
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "Draft" } })
  flush()
  const worker = initial()
  worker.revision = 2
  worker.settings.extensions[0].text = "From the worker"
  mocks.data = worker
  setStamp(2)
  flush()
  fireEvent.input(input, { target: { value: "Keep it clear" } })
  flush()
  expectUnsaved()
})

it("says each closed dropdown's value in its name (DITTO-4381)", async () => {
  mount()
  await screen.findByRole("textbox", { name: "Style" })
  for (const name of [
    "Apply to Your account",
    "Tone Default",
    "Response length Default",
    "Headers and lists Default",
    "Emoji Default",
  ])
    expect(screen.getByRole("button", { name })).toBeInTheDocument()
  expect(
    screen.getByRole("button", {
      name: "Update frequency Weekly",
      hidden: true,
    })
  ).toBeInTheDocument()
})

// DITTO-4116: an instruction with nothing in it did save, and stayed.
it("asks for text instead of saving a blank instruction", async () => {
  mount()
  activate(await screen.findByRole("button", { name: "Add instruction" }))
  const text = screen.getByRole("textbox", { name: "Custom instruction" })
  fireEvent.input(text, { target: { value: "   " } })
  flush()
  activate(screen.getByRole("button", { name: "Save instructions" }))
  expect(mocks.save).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Write this instruction or remove it."
  )
  expect(text).toHaveAccessibleDescription(
    "Write this instruction or remove it."
  )
  expect(document.activeElement).toBe(text)

  fireEvent.input(text, { target: { value: "Use metric units." } })
  flush()
  expect(screen.queryByRole("alert")).toBeNull()
  activate(screen.getByRole("button", { name: "Save instructions" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
})

it("saves a blank instruction that keeps a topic in sync", async () => {
  mount()
  activate(await screen.findByRole("button", { name: "Add instruction" }))
  fireEvent.input(
    screen.getAllByLabelText("Keep a topic in sync (optional)").at(-1)!,
    { target: { value: "close family" } }
  )
  flush()
  activate(screen.getByRole("button", { name: "Save instructions" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
})

it("still saves other changes beside an instruction stored blank", async () => {
  const stored = initial()
  stored.settings.extensions.push({
    ...stored.settings.extensions[0],
    key: "custom.blank",
    title: "Old blank",
    text: "",
  })
  const [data] = createStore(stored)
  mocks.data = data
  mount()
  fireEvent.input(await screen.findByRole("textbox", { name: "Style" }), {
    target: { value: "Be brief." },
  })
  flush()
  activate(screen.getByRole("button", { name: "Save instructions" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
})

it("asks for text when the topic of a topic-only instruction is cleared", async () => {
  const stored = initial()
  const topicOnly = {
    ...stored.settings.extensions[0],
    key: "custom.topic",
    title: "Family",
    text: "",
    syncQuery: "close family",
  }
  stored.settings.extensions.push(topicOnly)
  const [data] = createStore(stored)
  mocks.data = data
  mount()
  await screen.findByRole("textbox", { name: "Family" })
  const topic = screen
    .getAllByLabelText("Keep a topic in sync (optional)")
    .at(-1)!
  fireEvent.input(topic, { target: { value: "" } })
  flush()
  activate(screen.getByRole("button", { name: "Save instructions" }))
  expect(mocks.save).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Write this instruction or remove it."
  )
  fireEvent.input(topic, { target: { value: "close family" } })
  flush()
  expect(screen.queryByRole("alert")).toBeNull()
})
