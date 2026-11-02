import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SettingsAppRow } from "./SettingsAppShell"

afterEach(cleanup)

describe("compact app row status", () => {
  it("shows coming-soon status on an openable summary row", () => {
    render(() => (
      <SettingsAppRow
        icon={<span />}
        name="Example"
        summary="Preview the upcoming connector"
        status="coming-soon"
        statusInSummary
        onOpen={vi.fn()}
      />
    ))
    expect(screen.getByText("Coming soon")).toBeVisible()
    expect(screen.getByRole("button", { name: "Open Example" })).toBeEnabled()
  })

  it("omits the default available label on an openable summary row", () => {
    render(() => (
      <SettingsAppRow
        icon={<span />}
        name="Example"
        summary="Search your documents"
        status="available"
        statusInSummary
        onOpen={vi.fn()}
      />
    ))
    expect(screen.queryByText("Not connected")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open Example" })).toBeEnabled()
  })

  it("honors an explicit availability label in summary mode", () => {
    render(() => (
      <SettingsAppRow
        icon={<span />}
        name="Example"
        summary="Search your documents"
        status="available"
        availableLabel="Available without sign-in"
        statusInSummary
        onOpen={vi.fn()}
      />
    ))
    expect(screen.getByText("Available without sign-in")).toBeVisible()
    expect(screen.getByRole("button", { name: "Open Example" })).toBeEnabled()
  })

  it("keeps available no-auth rows noninteractive with their label", () => {
    render(() => (
      <SettingsAppRow
        icon={<span />}
        name="Example"
        summary="No sign-in required"
        status="available"
        availableLabel="Available"
        statusInSummary
      />
    ))
    expect(screen.getByText("Available")).toBeVisible()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
