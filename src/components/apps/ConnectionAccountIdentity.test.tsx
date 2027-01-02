import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { ComposioConnection } from "@/api/composio"
import ConnectionAccountIdentity from "./ConnectionAccountIdentity"

afterEach(cleanup)

describe("shared connection identity", () => {
  it("does not trust ACTIVE after credentials have been rejected", () => {
    render(() => (
      <ConnectionAccountIdentity
        connection={{
          id: "ca_a",
          alias: "Work",
          status: "ACTIVE",
          needsReconnect: true,
        }}
        fallbackLabel="Account"
      />
    ))
    expect(screen.getByText("Reconnect required")).toBeInTheDocument()
    expect(screen.queryByText("Ready to use")).not.toBeInTheDocument()
  })
  it.each([
    ["EXPIRED", "Access expired"],
    ["REVOKED", "Access revoked"],
    ["FAILED", "Connection failed"],
    ["INACTIVE", "Account unavailable"],
    ["INITIATED", "Waiting for authorization"],
  ] as const)("explains %s status in plain language", (status, label) => {
    render(() => (
      <ConnectionAccountIdentity
        connection={{ id: "ca_a", alias: "Work", status }}
        fallbackLabel="Account"
      />
    ))
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText(status)).not.toBeInTheDocument()
  })
  it("never presents a provider ID and keeps alias emails private", () => {
    render(() => (
      <ConnectionAccountIdentity
        connection={{
          id: "ca_opaque",
          alias: "ca_opaque",
          label: "ca_opaque",
          status: "ACTIVE",
        }}
        fallbackLabel="Google Docs account 1"
      />
    ))
    expect(screen.getByText("Google Docs account 1")).toBeInTheDocument()
    expect(screen.queryByText("ca_opaque")).not.toBeInTheDocument()
    cleanup()
    render(() => (
      <ConnectionAccountIdentity
        connection={{
          id: "ca_opaque",
          alias: "taylor@example.com",
          status: "ACTIVE",
        }}
        fallbackLabel="Google Docs account 1"
      />
    ))
    expect(screen.queryByText("taylor@example.com")).not.toBeInTheDocument()
    expect(screen.getByText("t•••••@example.com")).toBeInTheDocument()
  })

  it("wraps a long address only while it is revealed", async () => {
    const email = `maya.${"w".repeat(50)}@example.invalid`
    render(() => (
      <ConnectionAccountIdentity
        connection={{ id: "ca_a", alias: email, status: "ACTIVE" }}
        fallbackLabel="Account"
      />
    ))
    const toggle = screen.getByRole("button", { name: "Reveal account email" })
    const masked = toggle.textContent!
    expect(screen.getByText(masked)).toHaveClass("truncate")
    await fireEvent.click(toggle)
    flush()
    const shown = screen.getByText(email)
    expect(shown).not.toHaveClass("truncate")
    expect(shown).toHaveClass("whitespace-normal", "[overflow-wrap:anywhere]")
    await fireEvent.click(toggle)
    flush()
    expect(screen.queryByText(email)).not.toBeInTheDocument()
    expect(screen.getByText(masked)).toHaveClass("truncate")
  })

  it("prevents held Enter from revealing an account email again after hiding it", async () => {
    render(() => (
      <ConnectionAccountIdentity
        connection={{
          id: "ca_a",
          alias: "first@example.com",
          status: "ACTIVE",
        }}
        fallbackLabel="Account"
      />
    ))
    const toggle = screen.getByRole("button", { name: "Reveal account email" })
    await fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAccessibleName("Hide account email")
    expect(await fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
    await fireEvent.click(toggle)
    flush()
    const repeat = { key: "Enter", repeat: true }
    expect(await fireEvent.keyDown(toggle, repeat)).toBe(false)
    expect(
      await fireEvent.keyDown(toggle, { ...repeat, isComposing: true })
    ).toBe(true)
    expect(await fireEvent.keyDown(toggle, { key: " ", repeat: true })).toBe(
      true
    )
    expect(toggle).toHaveAccessibleName("Reveal account email")
    expect(screen.queryByText("first@example.com")).not.toBeInTheDocument()
  })

  it("resets email reveal when the account changes", () => {
    const [account, setAccount] = createSignal<ComposioConnection>({
      id: "ca_a",
      alias: "Work",
      status: "ACTIVE",
      identity: { email: "first@example.com", name: "First" },
    })
    render(() => (
      <ConnectionAccountIdentity
        connection={account()}
        fallbackLabel="Account"
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Reveal account email" })
    )
    flush()
    expect(screen.getByText("first@example.com")).toBeInTheDocument()
    setAccount({
      id: "ca_b",
      alias: "Personal",
      status: "ACTIVE",
      identity: { email: "second@example.com", name: "Second" },
    })
    flush()
    expect(screen.queryByText("first@example.com")).not.toBeInTheDocument()
    expect(screen.queryByText("second@example.com")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reveal account email" })
    ).toBeInTheDocument()
  })
})
