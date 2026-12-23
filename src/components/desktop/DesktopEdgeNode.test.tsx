/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import type {
  DesktopEdgeNodeStatus,
  DittoDesktopEdgeNodeAPI,
} from "@/types/desktop"
import DesktopEdgeNode from "./DesktopEdgeNode"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

const LABEL = "Contribute to the Ditto network (shadow test)"

function nodeStatus(
  patch: Partial<DesktopEdgeNodeStatus> = {}
): DesktopEdgeNodeStatus {
  return {
    enabled: false,
    state: "off",
    nodeId: null,
    heldObjects: 0,
    heldBytes: 0,
    quotaBytes: 2 * 1024 ** 3,
    lastPollAt: null,
    nextAttemptAt: null,
    ...patch,
  }
}

function bridge(initial: DesktopEdgeNodeStatus) {
  let current = initial
  let listener: ((status: DesktopEdgeNodeStatus) => void) | undefined
  const api = {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    setEnabled: vi.fn(async (enabled: boolean) => {
      current = enabled
        ? nodeStatus({
            enabled: true,
            state: "waiting_for_lane",
            nodeId: `edn_${"ab".repeat(16)}`,
            nextAttemptAt: Date.now() + 5000,
          })
        : nodeStatus()
      return { ok: true as const, value: current }
    }),
    onStatus: vi.fn((callback: (status: DesktopEdgeNodeStatus) => void) => {
      listener = callback
      return () => {
        listener = undefined
      }
    }),
  }
  window.dittoDesktop = { edgeNode: api } as never
  return {
    api: api as unknown as DittoDesktopEdgeNodeAPI,
    raw: api,
    push: (status: DesktopEdgeNodeStatus) => listener?.(status),
  }
}

// A real translation context, so plural forms interpolate as in the app.
const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopEdgeNode />
    </TranslationProvider>
  ))

async function statusLine(): Promise<HTMLElement> {
  return screen.findByTestId("desktop-edge-node-status")
}

describe("DesktopEdgeNode", () => {
  beforeEach(() => setTestFlags({}))
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
  })

  it("shows nothing outside the desktop app", () => {
    setTestFlags({ ditto_edge: true })
    mount()
    expect(screen.queryByText(LABEL)).toBeNull()
  })

  it("shows nothing until the beta flag is on", async () => {
    const { raw } = bridge(nodeStatus())
    mount()
    await waitFor(() => expect(raw.status).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByText(LABEL)).toBeNull()
  })

  it("turns the node on from the switch and shows that the test has not opened", async () => {
    setTestFlags({ ditto_edge: true })
    const { raw } = bridge(nodeStatus())
    mount()
    expect(await screen.findByText(LABEL)).toBeTruthy()
    expect(screen.getByText("Shadow test: no earnings yet")).toBeTruthy()
    // The opt-in says what it costs before anyone turns it on.
    expect(
      screen.getByText(
        "Uses up to 2 GB of storage and some background bandwidth, and runs whenever Ditto is open."
      )
    ).toBeTruthy()
    // ...and what leaves the computer: no account data, only these specs.
    expect(
      screen.getByText(
        "It holds only public Ditto files, never anything from your account. Ditto sees this computer's operating system, processor type and memory size."
      )
    ).toBeTruthy()
    expect((await statusLine()).textContent).toBe("Off")
    const toggle = screen.getByRole("switch", { name: LABEL })
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    expect((toggle as HTMLInputElement).checked).toBe(false)
    fireEvent.click(toggle)
    await waitFor(() => expect(raw.setEnabled).toHaveBeenCalledWith(true))
    await waitFor(async () =>
      expect((await statusLine()).textContent).toContain(
        "Waiting for the shadow test to open"
      )
    )
    expect(screen.getByText(`edn_${"ab".repeat(16)}`)).toBeTruthy()
  })

  it("follows status events while the node runs", async () => {
    setTestFlags({ ditto_edge: true })
    const { push } = bridge(nodeStatus({ enabled: true, state: "running" }))
    mount()
    await waitFor(async () =>
      expect((await statusLine()).textContent).toBe("Connecting to Ditto")
    )
    push(
      nodeStatus({
        enabled: true,
        state: "running",
        nodeId: `edn_${"cd".repeat(16)}`,
        heldObjects: 2,
        heldBytes: 5 * 1024 * 1024,
        lastPollAt: Date.now(),
      })
    )
    await waitFor(async () =>
      expect((await statusLine()).textContent).toMatch(
        /^Holding 5\.0 MB of 2\.00 GB \(2 objects\)\. Last check-in .+\.$/
      )
    )
    push(nodeStatus({ enabled: true, state: "error" }))
    await waitFor(async () =>
      expect((await statusLine()).textContent).toContain(
        "Can't reach Ditto right now"
      )
    )
  })

  it("keeps the switch for a node that is on even without the flag, so it can be turned off", async () => {
    const { raw } = bridge(
      nodeStatus({ enabled: true, state: "waiting_for_lane" })
    )
    mount()
    const toggle = await screen.findByRole("switch", { name: LABEL })
    await waitFor(() => expect((toggle as HTMLInputElement).checked).toBe(true))
    fireEvent.click(toggle)
    await waitFor(() => expect(raw.setEnabled).toHaveBeenCalledWith(false))
    // Off and unflagged: the setting disappears again.
    await waitFor(() => expect(screen.queryByText(LABEL)).toBeNull())
  })

  it("says so when the change could not be made", async () => {
    setTestFlags({ ditto_edge: true })
    const { raw } = bridge(nodeStatus())
    raw.setEnabled.mockResolvedValueOnce({
      ok: false,
      code: "edge-node-failed",
    } as never)
    mount()
    const toggle = await screen.findByRole("switch", { name: LABEL })
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    fireEvent.click(toggle)
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't change this setting. Try again."
    )
    expect((await statusLine()).textContent).toBe("Off")
  })

  it("says so when the status cannot be read, and recovers on the next status", async () => {
    setTestFlags({ ditto_edge: true })
    const { raw, push } = bridge(nodeStatus())
    raw.status.mockResolvedValueOnce({
      ok: false,
      code: "edge-node-failed",
    } as never)
    mount()
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't load this setting. Reopen Settings to try again."
    )
    const toggle = screen.getByRole("switch", { name: LABEL })
    expect(toggle.hasAttribute("disabled")).toBe(true)
    // Unknown is not off: no state is claimed until a status arrives.
    expect(screen.getByTestId("desktop-edge-node-status").textContent).toBe("")
    push(nodeStatus())
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    expect(screen.getByTestId("desktop-edge-node-status").textContent).toBe(
      "Off"
    )
  })
})
