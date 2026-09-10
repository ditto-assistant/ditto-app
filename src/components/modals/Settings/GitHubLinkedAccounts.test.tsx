import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { GitHubLinkedAccounts } from "./GitHubLinkedAccounts"

describe("GitHubLinkedAccounts", () => {
  it("marks only the current account without exposing private identity fields", () => {
    render(() => (
      <GitHubLinkedAccounts
        accounts={[
          { username: "personal-profile", current: true },
          { username: "work-profile", current: false },
        ]}
      />
    ))

    expect(
      screen.getByText("This Ditto account (@personal-profile)")
    ).toBeInTheDocument()
    expect(screen.getByText("@work-profile")).toBeInTheDocument()
    expect(screen.getAllByText("Current")).toHaveLength(1)
    expect(screen.queryByText(/private\.example/)).not.toBeInTheDocument()
  })

  it("renders an explicit empty state", () => {
    render(() => <GitHubLinkedAccounts accounts={[]} />)
    expect(
      screen.getByText("No linked Ditto accounts were reported.")
    ).toBeInTheDocument()
  })
})
