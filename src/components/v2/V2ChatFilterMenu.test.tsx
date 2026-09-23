import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, onCleanup, onMount } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import type { V2ChatsOrganize } from "./v2ChatsSidebarPrefs"
import V2ChatFilterMenu from "./V2ChatFilterMenu"

const dictionaries = import.meta.glob<Record<string, string>>(
  "../../locales/*.json",
  { eager: true, import: "default" }
)

const press = async (element: HTMLElement) => {
  await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
  await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
  await fireEvent.click(element)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.style.overflow = ""
})

describe("compact chat filter", () => {
  it("opens Archive without changing the chat grouping", async () => {
    const change = vi.fn()
    const openArchive = vi.fn()
    render(() => (
      <V2ChatFilterMenu
        value="by-agent"
        onChange={change}
        onOpenArchive={openArchive}
      />
    ))
    await press(screen.getByRole("button", { name: "Filter chats: Dittos" }))
    await press(await screen.findByRole("menuitem", { name: "Archive" }))
    expect(openArchive).toHaveBeenCalledOnce()
    expect(change).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
  })

  it.each(Object.entries(dictionaries))(
    "uses translated Ditto names and separate descriptions from %s",
    async (path, dictionary) => {
      const locale = path.split("/").at(-1)!.replace(".json", "")
      for (const key of [
        "Dittos",
        "Dittos and chats",
        "Dittos & chats",
        "Search Dittos",
        "Chats grouped by Ditto",
        "Apps",
        "Search app chats",
        "Chats grouped by app",
        "New Ditto",
        "Ditto name",
        "Create Ditto",
        "Close New Ditto sheet",
        "Ditto created",
        "Failed to create Ditto",
        "Dittos could not be refreshed.",
        "Retry Dittos",
        "Could not open Ditto settings. Please try again.",
        "Give your Ditto a focus. Its conversations stay together.",
        "Optional. Give your Ditto subjects, memories, or notes it should already know.",
        "Your first message starts a separate chat with this Ditto.",
        "This chat does not expose a verified Ditto resource scope.",
        "Try again after the Ditto connection is available.",
        "An assistant with its own context and chats",
        "Filter chats: {{filter}}",
        "Filter chats",
        "Recents",
        "Recent chats in one list",
        "Search chats",
        "Messaging apps",
      ])
        expect(dictionary[key], `${locale}: ${key}`).toBeTruthy()
      expect(dictionary["Filter chats: {{filter}}"]).toContain("{{filter}}")
      const [value, setValue] = createSignal<V2ChatsOrganize>("by-agent")
      render(() => (
        <TranslationProvider
          translations={{ [locale]: dictionary }}
          locale={locale}
          sourceLocale="en"
        >
          <V2ChatFilterMenu value={value()} onChange={setValue} />
        </TranslationProvider>
      ))
      const label = (filter: string) =>
        dictionary["Filter chats: {{filter}}"].replace(
          "{{filter}}",
          dictionary[filter]
        )
      const trigger = screen.getByRole("button", { name: label("Dittos") })
      await press(trigger)
      const dittos = await screen.findByRole("menuitemradio", {
        name: dictionary.Dittos,
      })
      expect(dittos).toHaveAccessibleDescription(
        dictionary["Chats grouped by Ditto"]
      )
      expect(dittos).toHaveAttribute("aria-checked", "true")
      const apps = screen.getByRole("menuitemradio", {
        name: dictionary.Apps,
      })
      expect(apps).toHaveAccessibleDescription(
        dictionary["Chats grouped by app"]
      )
      await press(apps)
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      expect(trigger).toHaveAccessibleName(label("Apps"))
      expect(value()).toBe("by-app")
      await press(trigger)
      await press(
        screen.getByRole("menuitemradio", { name: dictionary.Recents })
      )
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      expect(trigger).toHaveAccessibleName(label("Recents"))
      expect(value()).toBe("one-list")
    }
  )

  it.each(["ArrowDown", "Enter", " "])(
    "opens with %j under a scroll lock without looping over a scrollable ancestor",
    async (key) => {
      document.documentElement.style.overflow = "hidden"
      const getStyle = window.getComputedStyle.bind(window)
      let scrollParentVisits = 0
      // Bound the real upstream traversal so a regression fails instead of
      // hanging the test process. Kobalte re-visits this same parent forever.
      vi.spyOn(window, "getComputedStyle").mockImplementation(
        (node, pseudo) => {
          if (
            node.matches("[data-filter-scroll-parent]") &&
            ++scrollParentVisits > 12
          )
            throw new Error("Keyboard opening repeated the same scroll parent")
          return getStyle(node, pseudo)
        }
      )
      const close = vi.fn()
      function Drawer() {
        let panel!: HTMLDivElement
        onMount(() =>
          onCleanup(
            activateModalFocusTrap({ modalElement: panel, onClose: close })
          )
        )
        return (
          <div
            ref={(node) => {
              panel = node
            }}
            role="dialog"
            aria-label="App menu"
            data-modal-root="true"
            data-modal-z-index="120"
          >
            <nav data-filter-scroll-parent style={{ overflow: "auto" }}>
              <V2ChatFilterMenu value="by-agent" onChange={() => {}} />
            </nav>
          </div>
        )
      }
      render(() => <Drawer />)
      const trigger = screen.getByRole("button", {
        name: "Filter chats: Dittos",
      })
      await waitFor(() => expect(trigger).toHaveFocus())
      await fireEvent.keyDown(trigger, { key })
      const agents = await screen.findByRole("menuitemradio", {
        name: "Dittos",
      })
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      await waitFor(() => expect(agents).toHaveFocus())
      await fireEvent.keyDown(agents, { key: "Escape" })
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(close).not.toHaveBeenCalled()
    }
  )

  it("exposes exact radio names, separate descriptions and the current explicit choice", async () => {
    const [value, setValue] = createSignal<V2ChatsOrganize>("by-agent")
    const change = vi.fn((next: V2ChatsOrganize) => setValue(next))
    render(() => <V2ChatFilterMenu value={value()} onChange={change} />)
    const trigger = screen.getByRole("button", { name: "Filter chats: Dittos" })
    expect(trigger).toHaveAttribute("title", "Filter chats: Dittos")
    expect(trigger.querySelector(".v2-chat-contacts__filter-dot")).toBeNull()
    expect(change).not.toHaveBeenCalled()
    await press(trigger)
    const agents = await screen.findByRole("menuitemradio", {
      name: "Dittos",
    })
    const apps = screen.getByRole("menuitemradio", { name: "Apps" })
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull()
    const recents = screen.getByRole("menuitemradio", {
      name: "Recents",
    })
    expect(agents).toHaveAttribute("aria-checked", "true")
    expect(agents).toHaveAccessibleDescription("Chats grouped by Ditto")
    expect(apps).toHaveAttribute("aria-checked", "false")
    expect(apps).toHaveAccessibleDescription("Chats grouped by app")
    expect(recents).toHaveAttribute("aria-checked", "false")
    expect(recents).toHaveAccessibleDescription("Recent chats in one list")
    await press(apps)
    expect(change).toHaveBeenCalledExactlyOnceWith("by-app")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(screen.getByRole("button", { name: "Filter chats: Apps" })).toBe(
      trigger
    )
    expect(
      trigger.querySelector(".v2-chat-contacts__filter-dot")
    ).not.toBeNull()
    await press(trigger)
    await press(screen.getByRole("menuitemradio", { name: "Recents" }))
    expect(change).toHaveBeenLastCalledWith("one-list")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await press(trigger)
    expect(
      await screen.findByRole("menuitemradio", { name: "Recents" })
    ).toHaveAttribute("aria-checked", "true")
    await press(screen.getByRole("menuitemradio", { name: "Dittos" }))
    expect(change).toHaveBeenLastCalledWith("by-agent")
    expect(trigger.querySelector(".v2-chat-contacts__filter-dot")).toBeNull()
  })

  it("keeps the shared portal interactive and lets Escape dismiss the menu before its drawer", async () => {
    const close = vi.fn()
    const change = vi.fn()
    function Drawer() {
      let panel!: HTMLDivElement
      onMount(() =>
        onCleanup(
          activateModalFocusTrap({ modalElement: panel, onClose: close })
        )
      )
      return (
        <div
          ref={(node) => {
            panel = node
          }}
          role="dialog"
          aria-label="App menu"
          data-modal-root="true"
          data-modal-z-index="120"
        >
          <V2ChatFilterMenu value="by-agent" onChange={change} />
        </div>
      )
    }
    render(() => <Drawer />)
    const trigger = screen.getByRole("button", { name: "Filter chats: Dittos" })
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const menu = await screen.findByRole("menu", { name: "Filter chats" })
    expect(getInteractiveOverlayRoot().contains(menu)).toBe(true)
    expect(menu.closest("[inert]")).toBeNull()
    expect(menu.closest('[aria-hidden="true"]')).toBeNull()
    menu.focus()
    await fireEvent.keyDown(menu, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(close).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
    await fireEvent.keyDown(trigger, { key: "Escape" })
    expect(close).toHaveBeenCalledOnce()
  })
})
