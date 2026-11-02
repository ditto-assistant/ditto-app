/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import { render, waitFor } from "@solidjs/testing-library"
import { useSearchParams } from "@solidjs/router"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import { type DraftFormRoute, useDraftFormRoute } from "./useDraftFormRoute"

interface Row {
  id: string
  name: string
}

// Renders the hook inside a real Router so useSearchParams reads/writes the
// jsdom URL exactly as in the app. `rows` simulates the async-loading list.
function mountHook(initialPath: string) {
  window.history.replaceState({}, "", initialPath)
  const [rows, setRows] = createSignal<Row[]>([])
  const [listReady, setListReady] = createSignal(false)
  let api!: DraftFormRoute<Row>
  let search!: ReturnType<typeof useSearchParams>[0]

  const Harness = () => {
    api = useDraftFormRoute<Row>({
      paramKey: "redit",
      clearParams: ["r", "run"],
      find: (id) => rows().find((x) => x.id === id),
      listReady,
    })
    ;[search] = useSearchParams()
    return null
  }

  render(() => <TestRouter routes={[{ path: "*", component: Harness }]} />)

  return {
    api: () => api,
    setRows,
    setListReady,
    redit: () => (typeof search.redit === "string" ? search.redit : null),
    r: () => (typeof search.r === "string" ? search.r : null),
  }
}

describe("useDraftFormRoute", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/")
  })

  it("openNew writes ?redit=new and reports a new-form session", async () => {
    const h = mountHook("/")
    h.api().openNew()
    await waitFor(() => expect(h.redit()).toBe("new"))
    expect(h.api().target()).toBe("new")
    expect(h.api().hasRoute()).toBe(true)
    expect(h.api().isResolving()).toBe(false)
  })

  it("reflectCreatedId swaps the URL to the new id WITHOUT changing the live session", async () => {
    const h = mountHook("/")
    h.api().openNew()
    await waitFor(() => expect(h.redit()).toBe("new"))

    // Autosave created the draft row — reflect its id into the URL.
    h.api().reflectCreatedId("draft-1")
    await waitFor(() => expect(h.redit()).toBe("draft-1"))

    // Session must stay "new" so the mounted form is never torn down mid-edit,
    // even though the list doesn't yet contain draft-1.
    expect(h.api().target()).toBe("new")
    expect(h.api().isResolving()).toBe(false)
  })

  it("cold-loads a redit deep link once the list resolves", async () => {
    const h = mountHook("/settings/recipes?redit=abc")

    // List still loading: the form area is shown but resolving (spinner), not a
    // blank form.
    expect(h.api().hasRoute()).toBe(true)
    expect(h.api().isResolving()).toBe(true)
    expect(h.api().target()).toBe(null)

    // List arrives → the session opens on the resolved entity.
    const row = { id: "abc", name: "Resumed draft" }
    h.setRows([row])
    await waitFor(() => expect(h.api().target()).toEqual(row))
    expect(h.api().isResolving()).toBe(false)
  })

  it("drops a stale id once the list is ready and the entity is missing", async () => {
    const h = mountHook("/settings/recipes?redit=ghost")
    expect(h.api().isResolving()).toBe(true) // list not ready yet

    // List finished loading and 'ghost' isn't in it (deleted / bad link).
    h.setListReady(true)
    await waitFor(() => expect(h.redit()).toBe(null))
    expect(h.api().hasRoute()).toBe(false)
    expect(h.api().target()).toBe(null)
  })

  it("openExisting clears sibling selection params and opens on the entity", async () => {
    const h = mountHook("/settings/recipes?r=live-1&run=run-9")
    const row = { id: "d2", name: "Draft two" }
    h.api().openExisting(row)
    await waitFor(() => expect(h.redit()).toBe("d2"))
    expect(h.r()).toBe(null) // ?r and ?run cleared
    expect(h.api().target()).toEqual(row)
  })

  it("close drops the param and clears the session", async () => {
    const h = mountHook("/")
    h.api().openNew()
    await waitFor(() => expect(h.redit()).toBe("new"))
    h.api().close()
    await waitFor(() => expect(h.redit()).toBe(null))
    expect(h.api().target()).toBe(null)
    expect(h.api().hasRoute()).toBe(false)
  })

  it("closes the session when the URL param disappears (browser back)", async () => {
    const h = mountHook("/settings/recipes?redit=new")
    await waitFor(() => expect(h.api().target()).toBe("new"))

    // Simulate back-navigation removing the param.
    window.history.replaceState({}, "", "/settings/recipes")
    window.dispatchEvent(new PopStateEvent("popstate"))
    await waitFor(() => expect(h.api().target()).toBe(null))
  })
})
