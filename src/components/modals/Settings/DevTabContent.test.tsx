import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DevTabContent from "./DevTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => {
  const options = [
    {
      id: "staging-1",
      label: "Staging 1",
      host: "staging-api.heyditto.ai",
      url: "https://staging-api.heyditto.ai",
      queryValue: "staging-api",
    },
    {
      id: "production",
      label: "Production",
      host: "api.heyditto.ai",
      url: "https://api.heyditto.ai",
      queryValue: "prod",
    },
  ]
  return {
    options,
    state: {
      active: options[1].url,
      configured: null as string | null,
      unlocked: true,
    },
    setConfigured: vi.fn(),
    clearConfigured: vi.fn(),
    clearQueryCaches: vi.fn(),
    copyTextToClipboard: vi.fn(),
  }
})

vi.mock("@/lib/apiBase", () => ({
  DEV_API_BASE_OPTIONS: mocks.options,
  DEV_API_BASE_QUERY_PARAMS: ["apiBase", "dittoApiBase", "stagingApi"],
  getAPIBaseURL: () => mocks.state.active,
  getConfiguredDevAPIBaseURL: () => mocks.state.configured,
  getDefaultAPIBaseURL: () => mocks.options[1].url,
  getDevAPIBaseOptionByURL: (url: string) =>
    mocks.options.find((option) => option.url === url),
  isDevAPIBaseSelectionEnabled: () => mocks.state.unlocked,
  setConfiguredDevAPIBaseURL: mocks.setConfigured,
  clearConfiguredDevAPIBaseURL: mocks.clearConfigured,
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string) => value,
}))
vi.mock("@/lib/queryClient", () => ({
  clearQueryCaches: mocks.clearQueryCaches,
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

describe("DevTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Keep reloadAfterBackendChange from reloading jsdom. Timers are never run.
    vi.useFakeTimers()
    mocks.state.active = mocks.options[1].url
    mocks.state.configured = null
    mocks.state.unlocked = true
    mocks.copyTextToClipboard.mockResolvedValue(true)
    window.history.replaceState({}, "", "/settings/dev")
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    window.history.replaceState({}, "", "/")
  })

  it("keeps a selected backend as a draft while the active backend stays marked in use", () => {
    render(() => <DevTabContent />)
    const backend = within(screen.getByRole("group", { name: "Backend" }))
    const staging = backend.getByRole("radio", {
      name: /Staging 1.*staging-api\.heyditto\.ai/,
    })
    const production = backend.getByRole("radio", {
      name: /Production.*api\.heyditto\.ai.*In use/,
    })
    const apply = screen.getByRole("button", { name: "Apply & Reload" })

    expect(production).toBeChecked()
    expect(staging).not.toBeChecked()
    expect(apply).toBeDisabled()

    fireEvent.click(staging)
    flush()

    expect(staging).toBeChecked()
    expect(production).not.toBeChecked()
    expect(apply).toBeEnabled()
    expect(production).toHaveAccessibleName(/In use/)
    expect(staging).not.toHaveAccessibleName(/In use/)
    expect(mocks.setConfigured).not.toHaveBeenCalled()
    expect(mocks.clearConfigured).not.toHaveBeenCalled()
    expect(mocks.clearQueryCaches).not.toHaveBeenCalled()

    fireEvent.click(production)
    flush()
    expect(apply).toBeDisabled()
  })

  it("saves the draft and clears backend caches only when Apply is clicked", () => {
    window.history.replaceState(
      {},
      "",
      "/settings/dev?apiBase=prod&dittoApiBase=prod&stagingApi=prod&graph=main#backend"
    )
    render(() => <DevTabContent />)
    fireEvent.click(screen.getByRole("radio", { name: /Staging 1/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Apply & Reload" }))
    flush()

    expect(mocks.setConfigured).toHaveBeenCalledExactlyOnceWith(
      mocks.options[0].url
    )
    expect(mocks.clearQueryCaches).toHaveBeenCalledOnce()
    expect(mocks.clearConfigured).not.toHaveBeenCalled()
    expect(window.location.search).toBe("?graph=main")
    expect(window.location.hash).toBe("#backend")
  })

  it("copies a link for the draft selection without applying it", async () => {
    render(() => <DevTabContent />)
    const link = screen.getByRole("textbox", { name: "Backend link" })
    expect(link).toHaveValue(
      `${window.location.origin}/settings/dev?apiBase=prod`
    )

    fireEvent.click(screen.getByRole("radio", { name: /Staging 1/ }))
    flush()
    const expectedLink = `${window.location.origin}/settings/dev?apiBase=staging-api`
    expect(link).toHaveValue(expectedLink)
    expect(link).toHaveAttribute("readonly")
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
    flush()
    await Promise.resolve()

    expect(mocks.copyTextToClipboard).toHaveBeenCalledExactlyOnceWith(
      expectedLink
    )
    expect(mocks.setConfigured).not.toHaveBeenCalled()
    expect(mocks.clearQueryCaches).not.toHaveBeenCalled()
  })

  it("restores the build default only when the user requests it", () => {
    mocks.state.configured = mocks.options[0].url
    mocks.state.active = mocks.options[0].url
    render(() => <DevTabContent />)

    expect(mocks.clearConfigured).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Use build default" }))
    flush()

    expect(mocks.clearConfigured).toHaveBeenCalledOnce()
    expect(mocks.clearQueryCaches).toHaveBeenCalledOnce()
    expect(mocks.setConfigured).not.toHaveBeenCalled()
  })

  it("does not offer a reset when no backend override exists", () => {
    render(() => <DevTabContent />)
    expect(
      screen.queryByRole("button", { name: "Use build default" })
    ).not.toBeInTheDocument()
  })

  it("does not silently select a named backend when a custom endpoint is active", () => {
    mocks.state.active = "http://localhost:3400"
    render(() => <DevTabContent />)

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked()
    }
    expect(
      screen.getByRole("button", { name: "Apply & Reload" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("textbox", { name: "Backend link" })
    ).not.toBeInTheDocument()
    expect(screen.getByText(mocks.state.active)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("radio", { name: /Staging 1/ }))
    flush()

    expect(screen.getByRole("button", { name: "Apply & Reload" })).toBeEnabled()
    expect(screen.getByRole("textbox", { name: "Backend link" })).toHaveValue(
      `${window.location.origin}/settings/dev?apiBase=staging-api`
    )
    expect(mocks.setConfigured).not.toHaveBeenCalled()
  })

  it("keeps pinned builds informative and read-only", () => {
    mocks.state.unlocked = false
    mocks.state.configured = mocks.options[0].url
    render(() => <DevTabContent />)

    expect(screen.getByText("Pinned build")).toBeInTheDocument()
    expect(screen.getAllByText(mocks.state.active).length).toBeGreaterThan(0)
    expect(screen.queryByRole("radio")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply & Reload" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Use build default" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "Backend link" })
    ).not.toBeInTheDocument()
    expect(mocks.setConfigured).not.toHaveBeenCalled()
    expect(mocks.clearConfigured).not.toHaveBeenCalled()
  })
})
