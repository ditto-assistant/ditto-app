/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  fireEvent,
  cleanup,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ProviderKeysSection } from "./ProviderKeysSection"
import { openProviderKeys, providerKeysRevealPending } from "@/lib/providerKeys"
import { beginHarnessSetup, clearHarnessSetup } from "@/lib/harnessSetupFlow"

const mocks = vi.hoisted(() => ({
  requestSettings: vi.fn(),
  returnFromSettings: vi.fn(),
}))

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: (props: {
    focusProvider?: string
    onProviderReady?: (provider: string) => void
  }) => (
    <>
      <div data-focus={props.focusProvider ?? ""}>API keys content</div>
      <button type="button" onClick={() => props.onProviderReady?.("cursor")}>
        Save Cursor
      </button>
    </>
  ),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "keys-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "main",
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  returnFromSettings: mocks.returnFromSettings,
}))

afterEach(() => {
  cleanup()
  clearHarnessSetup()
})

describe("ProviderKeysSection (DITTO-2127)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
  })

  it("holds the full key editor behind Your model provider keys", () => {
    render(() => <ProviderKeysSection />)
    const disclosure = screen
      .getByText("Your model provider keys")
      .closest("details")!
    expect(disclosure).not.toHaveAttribute("open")
    expect(disclosure).toContainElement(screen.getByText("API keys content"))
  })

  it("opens Models with the keys expanded and in view when asked", async () => {
    render(() => <ProviderKeysSection />)
    const disclosure = screen
      .getByText("Your model provider keys")
      .closest("details")!
    openProviderKeys()
    flush()
    expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith("models")
    await waitFor(() => expect(disclosure.open).toBe(true))
    expect(disclosure.scrollIntoView).toHaveBeenCalled()
    expect(providerKeysRevealPending()).toBe(false)
    // Closing it again is the person's call; the request does not reopen it.
    disclosure.open = false
    flush()
    expect(disclosure.open).toBe(false)
  })

  it.each(["claude", "openai", "cursor", "google-ai"])(
    "keeps the requested provider %s through the route change",
    async (provider) => {
      openProviderKeys(provider)
      flush()
      render(() => <ProviderKeysSection />)
      await waitFor(() =>
        expect(screen.getByText("API keys content")).toHaveAttribute(
          "data-focus",
          provider
        )
      )
      expect(providerKeysRevealPending()).toBe(false)
    }
  )

  it("honors an explicit choice over an older pending task", async () => {
    beginHarnessSetup({
      userId: "keys-user",
      kgID: "main",
      jobId: "job-1",
      harness: "claude-code",
      provider: "anthropic",
    })
    openProviderKeys("cursor")
    flush()
    render(() => <ProviderKeysSection />)
    await waitFor(() =>
      expect(screen.getByText("API keys content")).toHaveAttribute(
        "data-focus",
        "cursor"
      )
    )
    expect(screen.queryByRole("status")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Save Cursor" }))
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      /Add the execution key for/
    )
    expect(screen.getByText("API keys content")).toHaveAttribute(
      "data-focus",
      "anthropic"
    )
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()
  })

  it("takes a coding task's execution-key setup and focuses its provider", () => {
    beginHarnessSetup({
      userId: "keys-user",
      kgID: "main",
      jobId: "job-1",
      harness: "claude-code",
      provider: "anthropic",
    })
    flush()
    render(() => <ProviderKeysSection />)
    expect(
      screen.getByText("Your model provider keys").closest("details")
    ).toHaveAttribute("open")
    expect(screen.getByRole("status")).toHaveTextContent(
      /Add the execution key for/
    )
    expect(screen.getByText("API keys content")).toHaveAttribute(
      "data-focus",
      "anthropic"
    )
  })
})

it("ignores a coding task's setup that belongs to another account or graph", () => {
  beginHarnessSetup({
    userId: "someone-else",
    kgID: "main",
    jobId: "job-2",
    harness: "claude-code",
    provider: "anthropic",
  })
  flush()
  render(() => <ProviderKeysSection />)
  expect(
    screen.getByText("Your model provider keys").closest("details")
  ).not.toHaveAttribute("open")
  expect(screen.queryByRole("status")).toBeNull()
})

it("drops a reveal request the Models page never showed", () => {
  vi.useFakeTimers()
  try {
    openProviderKeys()
    flush()
    expect(providerKeysRevealPending()).toBe(true)
    vi.advanceTimersByTime(10_000)
    flush()
    expect(providerKeysRevealPending()).toBe(false)
    // A later visit does not open the keys for that old request.
    render(() => <ProviderKeysSection />)
    expect(
      screen.getByText("Your model provider keys").closest("details")
    ).not.toHaveAttribute("open")
  } finally {
    vi.useRealTimers()
  }
})
