import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { GoalText } from "./GoalText"

afterEach(cleanup)

describe("GoalText", () => {
  it("shows input references as small tokens with the input's name", () => {
    const { container } = render(() => (
      <p>
        <GoalText
          text="Summarize PRs in inputs.repository since inputs.since"
          inputs={[
            { name: "repository", label: "Repository" },
            { name: "since" },
          ]}
        />
      </p>
    ))
    expect(container.textContent).toBe(
      "Summarize PRs in Repository since Since"
    )
    const tokens = [...container.querySelectorAll("[data-input-token]")]
    expect(tokens.map((el) => el.textContent)).toEqual(["Repository", "Since"])
    expect(container.textContent).not.toContain("inputs.")
  })
})
