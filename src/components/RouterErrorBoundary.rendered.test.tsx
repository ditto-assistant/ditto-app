/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { createMemo, Loading, onSettled } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RouterErrorBoundary } from "./RouterErrorBoundary"

import type { JSX } from "@solidjs/web"

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: vi.fn(),
  isOutdatedChunkError: () => false,
  recoverFromStaleChunk: vi.fn(() => true),
  staleChunkReloadedRecently: () => false,
}))

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const Boom = (): never => {
  throw new Error("route exploded")
}

/** A route whose data fails after it first suspends. */
const AsyncBoom = () => {
  const data = createMemo(async () => {
    await sleep(5)
    throw new Error("route data exploded")
  })
  return <p>{String(data())}</p>
}

const AsyncOk = () => {
  const data = createMemo(async () => {
    await sleep(5)
    return "route data"
  })
  return <p>{data()}</p>
}

/**
 * FullApp used to mark the build booted from its own onSettled, OUTSIDE the
 * root boundary. This reproduces that placement next to the new signal.
 */
function renderBoth(child: () => JSX.Element) {
  const onRendered = vi.fn()
  const outerSettled = vi.fn()
  const Outer = (props: { children: JSX.Element }) => {
    onSettled(() => outerSettled())
    return props.children
  }
  render(() => (
    <Outer>
      <Loading fallback={<p>loading</p>}>
        <RouterErrorBoundary onRendered={onRendered}>
          {child()}
        </RouterErrorBoundary>
      </Loading>
    </Outer>
  ))
  return { onRendered, outerSettled }
}

describe("RouterErrorBoundary onRendered (DITTO-1788)", () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("reports a route that renders", async () => {
    const { onRendered } = renderBoth(() => <p>home</p>)
    await waitFor(() => expect(onRendered).toHaveBeenCalledOnce())
    expect(screen.getByText("home")).toBeTruthy()
  })

  it("reports a route whose async data settles successfully", async () => {
    const { onRendered } = renderBoth(() => <AsyncOk />)
    await screen.findByText("route data")
    await waitFor(() => expect(onRendered).toHaveBeenCalledOnce())
  })

  it("does not report a route that throws while rendering", async () => {
    const { onRendered, outerSettled } = renderBoth(() => <Boom />)
    await screen.findByText("Something Went Wrong")
    await sleep(20)
    expect(onRendered).not.toHaveBeenCalled()
    // Negative control: the old placement vouched for this crash.
    expect(outerSettled).toHaveBeenCalled()
  })

  it("does not report a route whose async data settles into an error", async () => {
    const { onRendered, outerSettled } = renderBoth(() => <AsyncBoom />)
    await screen.findByText("Something Went Wrong")
    await sleep(20)
    expect(onRendered).not.toHaveBeenCalled()
    expect(outerSettled).toHaveBeenCalled()
  })
})
