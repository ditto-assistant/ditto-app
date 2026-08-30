/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import DevTabContent from "./DevTabContent"

const mocks = vi.hoisted(() => ({
  effectiveBaseURL: "http://localhost:4100",
  configuredBaseURL: null as string | null,
  buildDefaultBaseURL: "http://localhost:4100",
  backendOptions: [
    {
      id: "staging-1",
      label: "Staging 1",
      host: "staging-api.heyditto.ai",
      url: "https://staging-api.heyditto.ai",
      queryValue: "staging-api",
    },
    {
      id: "staging-2",
      label: "Staging 2",
      host: "staging-api-2.heyditto.ai",
      url: "https://staging-api-2.heyditto.ai",
      queryValue: "staging-api-2",
    },
  ] as const,
}))

vi.mock("@/lib/apiBase", () => ({
  clearConfiguredDevAPIBaseURL: vi.fn(),
  DEV_API_BASE_OPTIONS: mocks.backendOptions,
  DEV_API_BASE_QUERY_PARAMS: ["apiBase", "dittoApiBase", "stagingApi"],
  getAPIBaseURL: () => mocks.effectiveBaseURL,
  getConfiguredDevAPIBaseURL: () => mocks.configuredBaseURL,
  getDefaultAPIBaseURL: () => mocks.buildDefaultBaseURL,
  getDevAPIBaseOptionByURL: (url: string) =>
    mocks.backendOptions.find((option) => option.url === url),
  isDevAPIBaseSelectionEnabled: () => true,
  setConfiguredDevAPIBaseURL: vi.fn(),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/lib/queryClient", () => ({ clearQueryCaches: vi.fn() }))

describe("DevTabContent", () => {
  beforeEach(() => {
    mocks.effectiveBaseURL = "http://localhost:4100"
    mocks.configuredBaseURL = null
    mocks.buildDefaultBaseURL = "http://localhost:4100"
    window.history.replaceState({}, "", "/settings/dev")
  })

  it("does not check a named backend when the effective endpoint is custom", () => {
    render(() => <DevTabContent />)

    expect(screen.getByText("Custom")).toBeInTheDocument()
    expect(screen.getAllByText("http://localhost:4100")).toHaveLength(2)
    expect(screen.getByRole("button", { name: /Staging 1/ })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    expect(screen.getByRole("button", { name: /Staging 2/ })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    expect(
      screen.getByRole("button", { name: "Apply & Reload" })
    ).toBeDisabled()
    expect(screen.getByRole("textbox")).toHaveValue("")
  })

  it("checks only the named backend matching the effective override", () => {
    mocks.effectiveBaseURL = "https://staging-api-2.heyditto.ai"
    mocks.configuredBaseURL = "https://staging-api-2.heyditto.ai"

    render(() => <DevTabContent />)

    expect(
      screen.getByText("Staging 2", { selector: "[data-slot=badge]" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Staging 1/ })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    expect(screen.getByRole("button", { name: /Staging 2/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("Connected")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Build Default" })).toBeEnabled()
    expect(screen.getByRole("textbox")).toHaveValue(
      "http://localhost:3000/settings/dev?apiBase=staging-api-2"
    )
  })

  it("creates a pending selection only after the user chooses a backend", () => {
    render(() => <DevTabContent />)

    fireEvent.click(screen.getByRole("button", { name: /Staging 1/ }))

    expect(screen.getByRole("button", { name: /Staging 1/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("button", { name: "Apply & Reload" })).toBeEnabled()
    expect(screen.getByRole("textbox")).toHaveValue(
      "http://localhost:3000/settings/dev?apiBase=staging-api"
    )
  })
})
