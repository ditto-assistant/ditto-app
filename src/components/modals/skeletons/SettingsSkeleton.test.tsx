import { flush } from "solid-js"
/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import SettingsSkeleton from "./SettingsSkeleton"

describe("SettingsSkeleton", () => {
  it("does not render stale settings navigation while the surface loads", () => {
    render(() => <SettingsSkeleton />)
    flush()

    expect(screen.queryByText("Account")).toBeNull()
    expect(screen.queryByText("Apps")).toBeNull()
    expect(screen.queryByText("Memory")).toBeNull()
    expect(screen.queryByText("Danger Zone")).toBeNull()
  })
})
