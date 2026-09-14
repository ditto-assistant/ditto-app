import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { createSurface } from "../runtime/surface"
import type { A2UIComponent } from "../runtime/types"
import { A2UISurface } from "./A2UIRenderer"

afterEach(cleanup)

function mount(component: A2UIComponent) {
  const surface = createSurface()
  surface.apply({
    version: "v0.9",
    createSurface: { surfaceId: "s", catalogId: "c" },
  })
  surface.apply({
    version: "v0.9",
    updateComponents: { surfaceId: "s", components: [component] },
  })
  return render(() => <A2UISurface surface={surface} />)
}

describe("A2UI brand roles", () => {
  it("uses the app D for the Ditto icon", () => {
    const { container } = mount({
      id: "root",
      component: "Icon",
      name: "ditto",
    })
    expect(
      container.querySelector('[data-v2-app-mark="sculptural-d"]')
    ).toBeTruthy()
    expect(
      container.querySelector('[data-ditto-mark="live-mode-avatar"]')
    ).toBeNull()
  })

  it("keeps the Live Mode face for the Ditto assistant avatar", () => {
    const { container } = mount({
      id: "root",
      component: "Avatar",
      name: "Ditto",
      kind: "ditto",
    })
    expect(
      container.querySelector('[data-ditto-mark="live-mode-avatar"]')
    ).toBeTruthy()
    expect(container.querySelector("[data-v2-app-mark]")).toBeNull()
  })
})
