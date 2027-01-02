import { readFileSync } from "node:fs"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { DittoBackendError } from "@/types/errors"
import { AppTranslationProvider } from "@/i18n"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { setNotificationScope } from "@/components/notifications/notificationList"
import {
  PIXEL_COLORS,
  PIXEL_PROPS,
  PIXEL_SHAPES,
} from "@/components/shell/PixelAvatar"
import {
  clearAgentsHomeSnapshot,
  clearAllAgentsHomeSnapshots,
  readAgentsHomeSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"
import { CustomizeAgentModal } from "./CustomizeAgentModal"
import {
  closeCustomizeAgentModal,
  customizeAgentTarget,
  openCustomizeAgentModal,
} from "./customizeAgentModalState"

const mocks = vi.hoisted(() => ({
  activeKg: "",
  activeUid: "alice" as string | null,
  updateChatAgent: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  notifyError: vi.fn(),
  dropDeletedChat: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ dropDeletedChat: mocks.dropDeletedChat }),
}))

vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({
    currentUser: mocks.activeUid ? { uid: mocks.activeUid } : null,
  }),
}))

vi.mock("@/api/chatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatAgents")>()),
  updateChatAgent: (...args: unknown[]) => mocks.updateChatAgent(...args),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.activeKg,
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))

vi.mock("@/lib/interactive-overlay-root", async () => ({
  ...(await vi.importActual<typeof import("@/lib/interactive-overlay-root")>(
    "@/lib/interactive-overlay-root"
  )),
  getInteractiveOverlayRoot: () => document.body,
}))

const mainAgent: ChatAgent = {
  id: "main",
  kind: "main",
  name: "Main Ditto",
  mainThreadId: "main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: new Date("2026-11-25T00:00:00Z"),
  metadata: {},
  connections: [],
}

const customAgent: ChatAgent = {
  id: "agent-research",
  kind: "chat",
  name: "Research Bot",
  mainThreadId: "agent-research",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 2,
  lastActivityAt: new Date("2026-11-25T00:00:00Z"),
  metadata: { avatar: { color: "sky", shape: "tall" } },
  connections: [],
}

it("lets the footer actions wrap when translated labels need more room", () => {
  const css = readFileSync(
    "src/components/agents/CustomizeAgentModal.css",
    "utf8"
  )
  const footer = css.match(/\.customize-agent-modal__footer\s*\{([^}]*)\}/)?.[1]
  expect(footer).toMatch(/flex-wrap:\s*wrap;/)
})

describe("CustomizeAgentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    clearAllAgentsHomeSnapshots()
    mocks.activeKg = ""
    mocks.activeUid = "alice"
    closeCustomizeAgentModal()
  })

  afterEach(() => {
    closeCustomizeAgentModal()
    cleanup()
  })

  function mountModal() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return {
      queryClient,
      ...render(() => (
        <QueryClientProvider client={queryClient}>
          <AppTranslationProvider>
            <ConfirmationDialogProvider>
              <CustomizeAgentModal />
            </ConfirmationDialogProvider>
          </AppTranslationProvider>
        </QueryClientProvider>
      )),
    }
  }

  it.each(["avatar", "name"] as const)(
    "identifies the selected namesake without changing the editable name (%s)",
    (focusField) => {
      mountModal()
      const agent =
        focusField === "avatar"
          ? customAgent
          : { ...customAgent, metadata: { logoKey: "slack" } }
      openCustomizeAgentModal(agent, {
        focusField,
        displayName: "Research Bot · search",
      })
      flush()
      expect(screen.getByRole("dialog")).toHaveAccessibleName(
        /Research Bot · search/
      )
      expect(screen.getByTestId("customize-agent-name-input")).toHaveValue(
        "Research Bot"
      )
      expect(screen.getByTestId("customize-agent-save")).toBeDisabled()
    }
  )

  it.each([customAgent, mainAgent])(
    "checks trimmed code points for a changed $kind name",
    (agent) => {
      mountModal()
      openCustomizeAgentModal(agent, { focusField: "name" })
      flush()
      const input = screen.getByTestId("customize-agent-name-input")
      const save = screen.getByTestId("customize-agent-save")
      fireEvent.input(input, { target: { value: "a".repeat(101) } })
      flush()
      expect(save).toBeDisabled()
      expect(input).toHaveAttribute("aria-invalid", "true")
      expect(input).toHaveAccessibleDescription("Use 100 characters or fewer.")
      fireEvent.submit(input.closest("form")!)
      flush()
      expect(mocks.updateChatAgent).not.toHaveBeenCalled()
      // Native maxlength counts UTF-16 units and would truncate valid emoji.
      expect(input).not.toHaveAttribute("maxlength")
      fireEvent.input(input, {
        target: { value: "  " + "😀".repeat(100) + "  " },
      })
      flush()
      expect(input).not.toHaveAttribute("aria-invalid")
      expect(input).not.toHaveAttribute("aria-describedby")
      expect(save).toBeEnabled()
    }
  )

  it("allows avatar-only edits for an unchanged legacy long name", async () => {
    const agent = { ...customAgent, name: "a".repeat(130) }
    mocks.updateChatAgent.mockResolvedValue({ ok: agent, err: null })
    mountModal()
    openCustomizeAgentModal(agent)
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-new-clothes"))
    flush()
    const save = screen.getByTestId("customize-agent-save")
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent.mock.calls[0]![1]).not.toHaveProperty("name")
  })

  it.each(["New Chat", " Main Agent "])(
    "focuses the rejected Ditto name and clears the error on edit (%s)",
    (value) => {
      mountModal()
      openCustomizeAgentModal(mainAgent, { focusField: "avatar" })
      flush()
      const input = screen.getByTestId("customize-agent-name-input")
      const save = screen.getByTestId("customize-agent-save")
      fireEvent.input(input, { target: { value } })
      flush()
      save.focus()
      fireEvent.click(save)
      flush()
      expect(input).toHaveFocus()
      expect(input).toHaveAttribute("aria-invalid", "true")
      expect(input).toHaveAccessibleDescription(
        "Please choose a different name for Ditto"
      )
      expect(mocks.updateChatAgent).not.toHaveBeenCalled()
      fireEvent.input(input, { target: { value: "Nova" } })
      flush()
      expect(input).not.toHaveAttribute("aria-invalid")
      expect(input).not.toHaveAttribute("aria-describedby")
    }
  )

  it.each([customAgent, mainAgent])(
    "prevents modified Enter from submitting a $kind name draft",
    (agent) => {
      mountModal()
      openCustomizeAgentModal(agent, { focusField: "name" })
      flush()
      const input = screen.getByTestId("customize-agent-name-input")
      fireEvent.input(input, { target: { value: "Draft" } })
      flush()
      expect(screen.getByTestId("customize-agent-save")).toBeEnabled()
      for (const init of [
        { shiftKey: true },
        { altKey: true },
        { ctrlKey: true },
        { metaKey: true },
        { keyCode: 229 },
      ]) {
        expect(fireEvent.keyDown(input, { key: "Enter", ...init })).toBe(false)
      }
      expect(
        fireEvent.keyDown(input, {
          key: "Enter",
          isComposing: true,
          keyCode: 229,
        })
      ).toBe(true)
      expect(
        fireEvent.keyDown(input, { key: "ArrowLeft", shiftKey: true })
      ).toBe(true)
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true)
      expect(input).toHaveValue("Draft")
      expect(mocks.updateChatAgent).not.toHaveBeenCalled()
    }
  )

  it.each(["name-input", "save", "new-clothes", "cancel"])(
    "prevents held Enter from activating %s twice",
    (id) => {
      mountModal()
      openCustomizeAgentModal(customAgent, { focusField: "avatar" })
      flush()
      fireEvent.input(screen.getByTestId("customize-agent-name-input"), {
        target: { value: "Draft" },
      })
      flush()
      const control = screen.getByTestId(`customize-agent-${id}`)
      expect(control).toBeEnabled()
      const enter = { key: "Enter" }
      const held = { ...enter, repeat: true }
      expect(fireEvent.keyDown(control, enter)).toBe(true)
      expect(fireEvent.keyDown(control, held)).toBe(false)
      expect(fireEvent.keyDown(control, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(control, { key: " ", repeat: true })).toBe(true)
      fireEvent.keyUp(control, enter)
      expect(fireEvent.keyDown(control, enter)).toBe(true)
    }
  )

  it.each(["pixel-shape-tall", "pixel-color-sky"])(
    "leaves modified and composing arrows alone on %s",
    (id) => {
      mountModal()
      openCustomizeAgentModal(customAgent, { focusField: "avatar" })
      flush()
      const selected = screen.getByTestId(id)
      const save = screen.getByTestId("customize-agent-save")
      selected.focus()
      for (const init of [
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
        { shiftKey: true },
        { isComposing: true },
        { keyCode: 229 },
      ]) {
        expect(
          fireEvent.keyDown(selected, { key: "ArrowRight", ...init })
        ).toBe(true)
        flush()
        expect(selected).toHaveFocus()
        expect(selected).toHaveAttribute("aria-checked", "true")
        expect(save).toBeDisabled()
      }

      fireEvent.keyDown(selected, { key: "ArrowRight" })
      flush()
      expect(selected).toHaveAttribute("aria-checked", "false")
      expect(document.activeElement).toHaveAttribute("aria-checked", "true")
      expect(save).toBeEnabled()
    }
  )

  it.each(["name-input", "save"])(
    "locks the draft while a save from %s is pending and permits retry",
    async (origin) => {
      let fail!: () => void
      mocks.updateChatAgent.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            fail = () => resolve({ err: new TypeError("Failed to fetch") })
          })
      )
      mountModal()
      openCustomizeAgentModal(customAgent)
      flush()
      const input = screen.getByTestId("customize-agent-name-input")
      const save = screen.getByTestId("customize-agent-save")
      const target = screen.getByTestId(`customize-agent-${origin}`)
      await fireEvent.input(input, { target: { value: "Writer" } })
      target.focus()
      const submit = () => fireEvent.submit(save.closest("form")!)
      submit()
      await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
      submit()
      await Promise.resolve()
      expect(mocks.updateChatAgent).toHaveBeenCalledOnce()
      expect(save).toHaveAttribute("aria-disabled", "true")
      expect(input).toHaveAttribute("readonly")
      expect(target).toHaveFocus()
      fail()
      await screen.findByRole("alert")
      expect(input).toHaveValue("Writer")
      expect(input).not.toHaveAttribute("readonly")
      expect(target).toHaveFocus()
      mocks.updateChatAgent.mockResolvedValueOnce({
        ok: { ...customAgent, name: "Writer" },
        err: null,
      })
      submit()
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(mocks.updateChatAgent).toHaveBeenCalledTimes(2)
    }
  )

  it("shows a failed save in the window and clears it on the next try", async () => {
    mocks.updateChatAgent.mockResolvedValueOnce({
      err: new TypeError("Failed to fetch"),
    })
    mountModal()
    openCustomizeAgentModal(customAgent)
    flush()
    const input = screen.getByTestId("customize-agent-name-input")
    input.focus()
    await fireEvent.input(input, { target: { value: "Writer" } })
    await fireEvent.click(screen.getByTestId("customize-agent-save"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Failed to update agent")
    expect(alert).toHaveTextContent("Check your connection and try again.")
    expect(input).toHaveValue("Writer")
    // Held notifications would repeat it after the window closes.
    expect(mocks.notifyError).not.toHaveBeenCalled()

    mocks.updateChatAgent.mockResolvedValueOnce({
      ok: { ...customAgent, name: "Writer" },
      err: null,
    })
    await fireEvent.click(screen.getByTestId("customize-agent-save"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.queryByText("Failed to update agent")).toBeNull()
  })

  it("keeps the typed name when the agent was deleted somewhere else (DITTO-5443)", async () => {
    mocks.updateChatAgent.mockResolvedValueOnce({
      err: new DittoBackendError({
        status: 410,
        code: "agent_deleted",
        message: "deleted",
      }),
    })
    mountModal()
    openCustomizeAgentModal(customAgent)
    flush()
    const input = screen.getByTestId("customize-agent-name-input")
    await fireEvent.input(input, { target: { value: "Writer" } })
    await fireEvent.click(screen.getByTestId("customize-agent-save"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This agent was deleted, so your changes weren't saved."
    )
    expect(input).toHaveValue("Writer")
    expect(mocks.dropDeletedChat).toHaveBeenCalledExactlyOnceWith(
      "agent-research",
      "agent",
      { kgID: "" }
    )
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it("renders every Pixel shape and 8 colors and lets the user rename and customize Main Ditto", async () => {
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...mainAgent,
        name: "Charles",
        metadata: { avatar: { color: "coral", shape: "ears" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "avatar" })
    flush()

    expect(screen.getByTestId("customize-agent-modal")).toBeTruthy()
    for (const shape of PIXEL_SHAPES) {
      expect(screen.getByTestId(`pixel-shape-${shape}`)).toBeTruthy()
    }
    for (const color of PIXEL_COLORS) {
      expect(screen.getByTestId(`pixel-color-${color}`)).toBeTruthy()
    }

    // Default Main Ditto name input opens empty with placeholder ready to type.
    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("")

    fireEvent.input(nameInput, { target: { value: "Charles" } })
    fireEvent.click(screen.getByTestId("pixel-shape-ears"))
    fireEvent.click(screen.getByTestId("pixel-color-coral"))
    flush()

    // Live preview reflects selected shape and color immediately.
    const previewPixel = screen
      .getByTestId("customize-agent-preview")
      .querySelector(".pixel-avatar")!
    expect(previewPixel.getAttribute("data-pixel-shape")).toBe("ears")
    expect(previewPixel.getAttribute("data-pixel-color")).toBe("coral")

    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Charles",
        avatar: { color: "coral", shape: "ears" },
      },
      undefined
    )
    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )
  })

  it("resets Main Ditto back to default name when cleared, and requires a non-empty name for custom agents", async () => {
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...mainAgent,
        name: "Main Ditto",
        metadata: { avatar: { color: "tide", shape: "round" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(
      { ...mainAgent, name: "Jim" },
      { focusField: "name" }
    )
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("Jim")

    fireEvent.input(nameInput, { target: { value: "   " } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Main Ditto",
      },
      undefined
    )

    // Appearance-only edit on a custom agent sends only avatar (never overwrites name).
    mocks.updateChatAgent.mockClear()
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...customAgent,
        metadata: { avatar: { color: "violet", shape: "drop" } },
      },
      err: null,
    })
    openCustomizeAgentModal(customAgent, { focusField: "avatar" })
    flush()
    fireEvent.click(screen.getByTestId("pixel-color-violet"))
    fireEvent.click(screen.getByTestId("pixel-shape-drop"))
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()
    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "agent-research",
      { avatar: { color: "violet", shape: "drop" } },
      undefined
    )

    // Custom agent cannot be saved with an empty name.
    openCustomizeAgentModal(customAgent, { focusField: "name" })
    flush()
    const customInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(customInput.value).toBe("Research Bot")
    fireEvent.input(customInput, { target: { value: "  " } })
    flush()
    expect(
      (screen.getByTestId("customize-agent-save") as HTMLButtonElement).disabled
    ).toBe(true)
  })

  it.each([
    { metadata: {}, pick: false, color: "amber", shape: "squircle" },
    {
      metadata: customAgent.metadata,
      pick: false,
      color: "sky",
      shape: "tall",
    },
    { metadata: {}, pick: true, color: "rose", shape: "squircle" },
  ])(
    "previews and saves a rename with $color / $shape",
    async ({ metadata, pick, color, shape }) => {
      const agent = { ...customAgent, name: "Code", metadata }
      mocks.updateChatAgent.mockResolvedValue({
        ok: { ...agent, name: "Writer" },
        err: null,
      })
      mountModal()
      openCustomizeAgentModal(agent)
      flush()
      if (pick) fireEvent.click(screen.getByTestId("pixel-color-rose"))
      fireEvent.input(screen.getByTestId("customize-agent-name-input"), {
        target: { value: "Writer" },
      })
      flush()
      const preview = screen
        .getByTestId("customize-agent-preview")
        .querySelector(".pixel-avatar")!
      expect(preview.getAttribute("data-pixel-color")).toBe(color)
      expect(preview.getAttribute("data-pixel-shape")).toBe(shape)
      for (const option of [`pixel-color-${color}`, `pixel-shape-${shape}`]) {
        expect(screen.getByTestId(option).getAttribute("aria-checked")).toBe(
          "true"
        )
      }
      fireEvent.click(screen.getByTestId("customize-agent-save"))
      flush()
      await waitFor(() =>
        expect(mocks.updateChatAgent).toHaveBeenCalledWith(
          agent.id,
          pick
            ? { name: "Writer", avatar: { color, shape } }
            : { name: "Writer" },
          undefined
        )
      )
    }
  )

  it.each(["pixel-color-signal", "pixel-shape-tall"])(
    "keeps a rename automatic after reselecting %s",
    async (id) => {
      const agent = { ...customAgent, name: "Code", metadata: {} }
      mocks.updateChatAgent.mockResolvedValue({
        ok: { ...agent, name: "Writer" },
        err: null,
      })
      mountModal()
      openCustomizeAgentModal(agent)
      flush()
      const selected = screen.getByTestId(id)
      expect(selected).toHaveAttribute("aria-checked", "true")
      fireEvent.click(selected)
      flush()
      const save = screen.getByTestId("customize-agent-save")
      expect(save).toBeDisabled()
      fireEvent.input(screen.getByTestId("customize-agent-name-input"), {
        target: { value: "Writer" },
      })
      flush()
      fireEvent.click(save)
      flush()
      await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
      expect(mocks.updateChatAgent).toHaveBeenCalledWith(
        agent.id,
        { name: "Writer" },
        undefined
      )
    }
  )

  it("preserves legacy headwear through name, color and shape edits", () => {
    mountModal()
    openCustomizeAgentModal({
      ...customAgent,
      id: "sim-chat-agent-ops",
      name: "Ops agent",
      metadata: { avatar: { body: 2, tint: 1, headwear: 6 } },
    })
    flush()
    const prop = () =>
      screen
        .getByTestId("customize-agent-preview")
        .querySelector(".pixel-avatar")
        ?.getAttribute("data-pixel-prop")
    expect(prop()).toBe("scholar")
    fireEvent.input(screen.getByTestId("customize-agent-name-input"), {
      target: { value: "Writer" },
    })
    flush()
    expect(prop()).toBe("scholar")
    fireEvent.click(screen.getByTestId("pixel-color-rose"))
    flush()
    expect(prop()).toBe("scholar")
    fireEvent.click(screen.getByTestId("pixel-shape-round"))
    flush()
    expect(prop()).toBe("scholar")
    fireEvent.click(screen.getByTestId("pixel-shape-tall"))
    flush()
    fireEvent.click(screen.getByTestId("pixel-color-signal"))
    flush()
    expect(prop()).toBe("scholar")
  })

  it("puts on new clothes and saves only those", async () => {
    mocks.updateChatAgent.mockResolvedValue({ ok: customAgent, err: null })
    mountModal()
    openCustomizeAgentModal({ ...customAgent, name: "Chef" })
    flush()
    const prop = () =>
      screen
        .getByTestId("customize-agent-preview")
        .querySelector(".pixel-avatar")!
        .getAttribute("data-pixel-prop")
    expect(prop()).toBe("toque")
    const button = screen.getByRole("button", { name: "New clothes" })
    const status = screen.getByRole("status")
    const labels: Record<string, string> = {
      none: "No accessories",
      headset: "Headset with microphone",
      readers: "Reading glasses",
      beret: "Beret",
      cansmax: "Over-ear headphones",
      bowtie: "Bow tie",
      scholar: "Graduation cap",
      tie: "Necktie",
      hoodie: "Hoodie",
      toque: "Chef’s hat",
      hardhat: "Hard hat",
    }
    expect(button).toHaveAttribute("aria-describedby", status.id)
    expect(button).toHaveAccessibleDescription("Chef’s hat")
    const seen = new Set([prop()])
    for (let i = 1; i < PIXEL_PROPS.length; i++) {
      fireEvent.click(screen.getByTestId("customize-agent-new-clothes"))
      flush()
      expect(screen.getByRole("status")).toBe(status)
      const label = labels[prop()!]!
      expect(status.textContent).toBe(label)
      expect(button).toHaveAccessibleDescription(label)
      seen.add(prop())
    }
    expect(seen.size).toBe(PIXEL_PROPS.length)
    const outfit = prop()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()
    await waitFor(() =>
      expect(mocks.updateChatAgent).toHaveBeenCalledWith(
        customAgent.id,
        { avatar: { outfit } },
        undefined
      )
    )
  })

  it("keeps saved clothes when the color changes", () => {
    mountModal()
    openCustomizeAgentModal({
      ...customAgent,
      metadata: { avatar: { outfit: "beret", headwear: 6 } },
    })
    flush()
    fireEvent.click(screen.getByTestId("pixel-color-rose"))
    flush()
    expect(
      screen
        .getByTestId("customize-agent-preview")
        .querySelector(".pixel-avatar")
        ?.getAttribute("data-pixel-prop")
    ).toBe("beret")
  })

  it("has no clothes for Main Ditto", () => {
    mountModal()
    openCustomizeAgentModal(mainAgent)
    flush()
    expect(screen.queryByTestId("customize-agent-new-clothes")).toBeNull()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("keeps Save disabled until the name, shape or color changes", () => {
    mountModal()
    openCustomizeAgentModal(customAgent, { focusField: "avatar" })
    flush()

    const save = () =>
      screen.getByTestId("customize-agent-save") as HTMLButtonElement
    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement

    // At rest nothing has changed.
    expect(save().disabled).toBe(true)

    // A name edit enables Save; reverting it (even with padding) disables it.
    fireEvent.input(nameInput, { target: { value: "Research Bot 2" } })
    flush()
    expect(save().disabled).toBe(false)
    fireEvent.input(nameInput, { target: { value: " Research Bot " } })
    flush()
    expect(save().disabled).toBe(true)

    // A color edit enables Save.
    fireEvent.click(screen.getByTestId("pixel-color-violet"))
    flush()
    expect(save().disabled).toBe(false)

    // Main Ditto at rest is also unchanged.
    openCustomizeAgentModal(mainAgent, { focusField: "avatar" })
    flush()
    expect(save().disabled).toBe(true)
  })

  it("customizes a fresh Space fallback Main using its own Space kgId", async () => {
    const spaceKg = "app_work_user1"
    const fallbackSpaceMain: ChatAgent = {
      ...mainAgent,
      id: "main",
      name: "",
      mainThreadId: "",
      kgId: spaceKg,
    }
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...fallbackSpaceMain,
        id: `main:${spaceKg}`,
        mainThreadId: `main:${spaceKg}`,
        name: "Work Ditto",
        metadata: { avatar: { color: "amber", shape: "drop" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(fallbackSpaceMain, { focusField: "avatar" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("")
    fireEvent.input(nameInput, { target: { value: "Work Ditto" } })
    fireEvent.click(screen.getByTestId("pixel-color-amber"))
    fireEvent.click(screen.getByTestId("pixel-shape-drop"))
    flush()

    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Work Ditto",
        avatar: { color: "amber", shape: "drop" },
      },
      spaceKg
    )
  })

  it("persists an in-flight rename only to the originating account snapshot if the active account changes mid-request", async () => {
    writeAgentsHomeDirectorySnapshot("alice", "", {
      agents: [{ ...mainAgent, name: "Alice Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })
    writeAgentsHomeDirectorySnapshot("bob", "", {
      agents: [{ ...mainAgent, name: "Bob Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })

    let resolveSave!: (value: { ok: ChatAgent; err: null }) => void
    mocks.updateChatAgent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )

    mocks.activeUid = "alice"
    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "name" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: "Jarvis" } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(resolveSave).toBeTypeOf("function"))

    // Account switches to Bob before Alice's mutation finishes.
    mocks.activeUid = "bob"
    resolveSave({
      ok: { ...mainAgent, name: "Jarvis" },
      err: null,
    })

    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )

    expect(readAgentsHomeSnapshot("alice", "")?.agents?.[0]?.name).toBe(
      "Jarvis"
    )
    expect(readAgentsHomeSnapshot("bob", "")?.agents?.[0]?.name).toBe(
      "Bob Main"
    )
  })

  it("does not recreate a cleared home snapshot if sign-out clears it while a rename is in flight", async () => {
    writeAgentsHomeDirectorySnapshot("alice", "", {
      agents: [{ ...mainAgent, name: "Alice Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })

    let resolveSave!: (value: { ok: ChatAgent; err: null }) => void
    mocks.updateChatAgent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )

    mocks.activeUid = "alice"
    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "name" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: "Jarvis" } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(resolveSave).toBeTypeOf("function"))

    // Sign-out clears Alice's snapshot while the rename is still in flight.
    mocks.activeUid = null
    clearAgentsHomeSnapshot("alice")
    resolveSave({
      ok: { ...mainAgent, name: "Jarvis" },
      err: null,
    })

    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )

    expect(readAgentsHomeSnapshot("alice", "")).toBeNull()
  })

  describe("closing with unsaved changes", () => {
    const question = () => screen.queryByText("Discard unsaved changes?")
    const nameInput = () => screen.getByTestId("customize-agent-name-input")
    const pressEscape = () =>
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      })
    const edits = {
      name: () => fireEvent.input(nameInput(), { target: { value: "Writer" } }),
      color: () => fireEvent.click(screen.getByTestId("pixel-color-coral")),
      shape: () => fireEvent.click(screen.getByTestId("pixel-shape-round")),
      clothes: () =>
        fireEvent.click(screen.getByTestId("customize-agent-new-clothes")),
    }

    function openWindow(agent = customAgent) {
      mountModal()
      openCustomizeAgentModal(agent)
      flush()
      nameInput().focus()
    }

    it.each(["name", "color", "shape", "clothes"] as const)(
      "asks before Escape drops a changed %s",
      async (edit) => {
        openWindow()
        edits[edit]()
        flush()
        pressEscape()
        fireEvent.click(
          await screen.findByRole("button", { name: "Discard changes" })
        )
        await waitFor(() => expect(customizeAgentTarget()).toBeNull())
        expect(mocks.updateChatAgent).not.toHaveBeenCalled()
      }
    )

    it("keeps the changes on Keep editing, then asks again on Cancel", async () => {
      openWindow()
      // The window puts focus on its first control shortly after it opens.
      await waitFor(() =>
        expect(screen.getByTestId("customize-agent-new-clothes")).toHaveFocus()
      )
      nameInput().focus()
      edits.name()
      flush()
      pressEscape()
      fireEvent.click(
        await screen.findByRole("button", { name: "Keep editing" })
      )
      await waitFor(() => expect(question()).toBeNull())
      expect(nameInput()).toHaveValue("Writer")
      await waitFor(() => expect(nameInput()).toHaveFocus())
      fireEvent.click(screen.getByTestId("customize-agent-cancel"))
      expect(
        await screen.findByText("Discard unsaved changes?")
      ).toBeInTheDocument()
    })

    it("closes without asking when a change was undone", async () => {
      openWindow()
      edits.name()
      flush()
      fireEvent.input(nameInput(), { target: { value: "Research Bot" } })
      flush()
      pressEscape()
      await waitFor(() => expect(customizeAgentTarget()).toBeNull())
      expect(question()).toBeNull()
    })

    it("closes without asking when the account changes", async () => {
      setNotificationScope("alice:")
      openWindow()
      edits.name()
      flush()
      setNotificationScope("bob:")
      await waitFor(() => expect(customizeAgentTarget()).toBeNull())
      expect(question()).toBeNull()
    })
  })
})
