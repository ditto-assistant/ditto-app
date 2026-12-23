import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TranslationProvider } from "solid-translate"

import { LanguageMenu } from "./LanguageMenu"

const LOCALES = ["en", "es", "ja"]

function renderMenu() {
  return render(() => (
    <TranslationProvider
      translations={{ sourceLocale: "en", locales: LOCALES, loaders: {} }}
      sourceLocale="en"
      persistLocale={{ key: "ditto:locale" }}
    >
      <LanguageMenu context="test" />
    </TranslationProvider>
  ))
}

function openMenu() {
  const trigger = screen.getByRole("button", { name: "Change language" })
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(trigger)
  flush()
  return trigger
}

describe("LanguageMenu", () => {
  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ""
  })

  it("lists every available locale by its own endonym", () => {
    renderMenu()
    openMenu()

    const items = screen.getAllByRole("menuitem")
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "English",
      "Español",
      "日本語",
    ])
  })

  it("switches the active locale and persists the choice", async () => {
    renderMenu()
    openMenu()

    // Kobalte menu items commit on pointerup, not a synthetic click.
    const spanish = screen.getByRole("menuitem", { name: /Español/ })
    fireEvent.pointerDown(spanish, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(spanish, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(spanish)
    flush()

    await vi.waitFor(() =>
      expect(localStorage.getItem("ditto:locale")).toBe("es")
    )
  })
})
