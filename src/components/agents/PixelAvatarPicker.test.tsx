import { render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { expect, it, vi } from "vitest"
import { PixelAvatarPicker } from "./PixelAvatarPicker"

it("localizes avatar titles and radio names, falling back for untranslated options", () => {
  render(() => (
    <TranslationProvider
      locale="es"
      translations={{
        es: {
          Amber: "Ámbar",
          Round: "Redonda",
          "{{color}} color": "color {{color}}",
          "{{shape}} shape": "forma {{shape}}",
        },
      }}
    >
      <PixelAvatarPicker
        color="amber"
        shape="round"
        onColorChange={vi.fn()}
        onShapeChange={vi.fn()}
        showPreview={false}
      />
    </TranslationProvider>
  ))
  expect(screen.getByRole("radio", { name: "color Ámbar" })).toHaveAttribute(
    "title",
    "Ámbar"
  )
  expect(screen.getByRole("radio", { name: "forma Redonda" })).toHaveAttribute(
    "title",
    "Redonda"
  )
  expect(screen.getByRole("radio", { name: "color Tide" })).toHaveAttribute(
    "title",
    "Tide"
  )
})
