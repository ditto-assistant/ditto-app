import { expect, it, vi } from "vitest"
vi.mock("./AssetIcon", () => ({ default: () => null }))
vi.mock("./CatalogPreviewList", () => ({
  mountCatalogPreviewList: () => () => {},
}))
it("restores normalized destination settings and clears search on popstate", async () => {
  document.body.innerHTML = '<div id="catalog"></div>'
  history.replaceState(
    null,
    "",
    "/catalog.html?tab=screens&device=desktop&theme=dark"
  )
  const listen = vi.spyOn(window, "addEventListener")
  await import("./catalog")
  const input = document.querySelector<HTMLInputElement>(
    'input[type="search"]'
  )!
  input.value = "old search"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  const popstate = listen.mock.calls.find(
    ([type]) => type === "popstate"
  )?.[1] as EventListener
  expect(popstate).toBeTypeOf("function")
  try {
    history.pushState(
      null,
      "",
      "/catalog.html?tab=elements&device=mobile&theme=light"
    )
    popstate(new PopStateEvent("popstate"))
    expect(
      document
        .querySelector('[data-mode="mobile"]')
        ?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(
      document.querySelector<HTMLSelectElement>(
        'select[aria-label="App theme"]'
      )?.value
    ).toBe("light")
    expect(
      document.querySelector<HTMLInputElement>('input[type="search"]')?.value
    ).toBe("")
    expect(location.search).toContain("device=mobile")
    expect(location.search).toContain("theme=light")
    history.pushState(
      null,
      "",
      "/catalog.html?tab=screens&device=wrong&theme=wrong"
    )
    popstate(new PopStateEvent("popstate"))
    expect(
      document.querySelector('[data-mode="both"]')?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(
      document.querySelector<HTMLSelectElement>(
        'select[aria-label="App theme"]'
      )?.value
    ).toBe("dark")
  } finally {
    window.removeEventListener("popstate", popstate)
    listen.mockRestore()
    document.body.replaceChildren()
    history.replaceState(null, "", "/")
  }
})
