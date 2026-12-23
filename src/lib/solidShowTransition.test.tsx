/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import {
  createMemo,
  createSignal,
  Errored,
  flush,
  Loading,
  Show,
} from "solid-js"
import { afterEach, describe, expect, it } from "vitest"

afterEach(() => {
  cleanup()
})

describe("solid-js <Show> under held <Loading> transitions", () => {
  it("does not throw a stale-read error when a held transition hides <Show> and a committed sibling signal updates", async () => {
    const [space, setSpace] = createSignal<"space" | "personal">("space")
    const [senderVersion, setSenderVersion] = createSignal(0)
    let resolvePersonal!: (value: string) => void
    const personalPending = new Promise<string>((resolve) => {
      resolvePersonal = resolve
    })

    const asyncRead = createMemo(() =>
      space() === "space" ? "ready-space" : personalPending
    )
    const departingRow = createMemo(() =>
      space() === "space" ? { id: "row-1", sender: "Grok Bot" } : undefined
    )
    const caught: unknown[] = []
    let leakedAccessor: (() => { id: string; sender: string }) | undefined

    const { container } = render(() => (
      <Errored
        fallback={(error) => {
          caught.push(error())
          return <div>error-boundary</div>
        }}
      >
        <Loading fallback={<div>loading</div>}>
          <Show when={departingRow()}>
            {(row) => {
              leakedAccessor = row
              const label = createMemo(
                () => `${senderVersion()}:${row().sender}`
              )
              return <div>{label()}</div>
            }}
          </Show>
          <span>{asyncRead()}</span>
        </Loading>
      </Errored>
    ))
    flush()
    expect(container.textContent).toBe("0:Grok Botready-space")

    // Switch spaces while an async read holds the <Loading> boundary.
    setSpace("personal")
    flush()
    expect(caught).toEqual([])
    expect(container.textContent).toBe("0:Grok Botready-space")

    // Another reactive value read inside the still-mounted <Show> updates
    // before the held transition settles. Without the patch, <Show>'s mutable
    // `shown` flag was already cleared to false by the uncommitted transition
    // and this throws "Stale read from <Show>." into <Errored>.
    setSenderVersion(1)
    flush()
    expect(caught).toEqual([])
    expect(container.textContent).toBe("0:Grok Botready-space")

    resolvePersonal("ready-personal")
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(caught).toEqual([])
    expect(container.textContent).toBe("ready-personal")

    // After the transition actually commits and unmounts the branch, a stale
    // read through a leaked accessor must still throw.
    expect(() => leakedAccessor!()).toThrow(
      /stale value from <Show>|Stale read from <Show>/
    )
  })

  it("handles synchronous unmount when another signal changes in the same flush", () => {
    const [row, setRow] = createSignal<{ id: string } | undefined>({
      id: "row-1",
    })
    const [other, setOther] = createSignal(0)
    const caught: unknown[] = []

    const { container } = render(() => (
      <Errored
        fallback={(error) => {
          caught.push(error())
          return <div>error-boundary</div>
        }}
      >
        <Show when={row()}>
          {(current) => {
            const label = createMemo(() => `${other()}:${current().id}`)
            return <div>{label()}</div>
          }}
        </Show>
      </Errored>
    ))
    flush()
    expect(container.textContent).toBe("0:row-1")

    setOther(1)
    setRow(undefined)
    flush()
    expect(caught).toEqual([])
    expect(container.textContent).toBe("")
  })

  it("recovers cleanly when the condition flips back to truthy before a held transition commits", async () => {
    const [space, setSpace] = createSignal<"space" | "personal">("space")
    const [senderVersion, setSenderVersion] = createSignal(0)
    let resolvePersonal!: (value: string) => void
    const personalPending = new Promise<string>((resolve) => {
      resolvePersonal = resolve
    })

    const asyncRead = createMemo(() =>
      space() === "space" ? "ready-space" : personalPending
    )
    const departingRow = createMemo(() =>
      space() === "space" ? { id: "row-1", sender: "Grok Bot" } : undefined
    )
    const caught: unknown[] = []

    const { container } = render(() => (
      <Errored
        fallback={(error) => {
          caught.push(error())
          return <div>error-boundary</div>
        }}
      >
        <Loading fallback={<div>loading</div>}>
          <Show when={departingRow()}>
            {(row) => {
              const label = createMemo(
                () => `${senderVersion()}:${row().sender}`
              )
              return <div>{label()}</div>
            }}
          </Show>
          <span>{asyncRead()}</span>
        </Loading>
      </Errored>
    ))
    flush()

    setSpace("personal")
    flush()
    setSpace("space")
    setSenderVersion(2)
    flush()
    expect(caught).toEqual([])
    expect(container.textContent).toBe("2:Grok Botready-space")

    resolvePersonal("ready-personal")
    await Promise.resolve()
    flush()
  })
})
