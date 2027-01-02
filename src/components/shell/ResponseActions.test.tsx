import { render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { describe, expect, it } from "vitest"
import { ResponseActions } from "./ResponseActions"

describe("ResponseActions", () => {
  it("renders every action inline, with no collapse toggle in front of them", () => {
    render(() => (
      <ResponseActions>
        <button type="button">Copy</button>
        <button type="button">More actions</button>
      </ResponseActions>
    ))

    const rail = screen.getByRole("group", { name: "Message actions" })

    // Actions are direct children of the rail — no intermediate wrapper that a
    // toggle could hide, and nothing that needs expanding before it is usable.
    expect(screen.getByText("Copy").parentElement).toBe(rail)
    expect(screen.getByText("More actions").parentElement).toBe(rail)

    // The old mobile-only "Show message actions" ellipsis is gone, so the
    // overflow menu is the only "…" in the row.
    expect(
      screen.queryByRole("button", { name: /message actions/i })
    ).toBeNull()
    expect(screen.getAllByRole("button")).toHaveLength(2)
  })

  it("localizes the message action group for both speakers", () => {
    render(() => (
      <TranslationProvider
        locale="es"
        translations={{ es: { "Message actions": "Acciones de mensajes" } }}
      >
        <ResponseActions>
          <button type="button">Copiar</button>
        </ResponseActions>
        <ResponseActions isUser>
          <button type="button">Editar</button>
        </ResponseActions>
      </TranslationProvider>
    ))

    expect(
      screen.getAllByRole("group", { name: "Acciones de mensajes" })
    ).toHaveLength(2)
  })

  it("reverses the rail for user messages", () => {
    render(() => (
      <ResponseActions isUser>
        <button type="button">Copy</button>
      </ResponseActions>
    ))

    expect(screen.getByRole("group", { name: "Message actions" })).toHaveClass(
      "is-user"
    )
  })
})
