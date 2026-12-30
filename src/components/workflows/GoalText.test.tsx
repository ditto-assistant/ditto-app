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

  it("marks an input the workflow no longer has as missing", () => {
    const { container } = render(() => (
      <p>
        <GoalText
          text="Write about inputs.topic for inputs.team"
          inputs={[{ name: "team", label: "Team" }]}
        />
      </p>
    ))
    expect(container.textContent).toBe("Write about Topic (missing) for Team")
    expect(
      container.querySelector('[data-input-token="missing"]')?.textContent
    ).toBe("Topic (missing)")
  })

  it("names an earlier step's result instead of its key", () => {
    const { container } = render(() => (
      <p>
        <GoalText
          text="Compare gathered.pages and gathered.picks for inputs.topic. Write a digest."
          inputs={[{ name: "topic", label: "Topic" }]}
          earlier={[
            { outputKey: "gathered", name: "Find and read pricing pages" },
            { outputKey: "digest", name: "Write it up" },
          ]}
        />
      </p>
    ))
    expect(container.textContent).toBe(
      "Compare Find and read pricing pages and Find and read pricing pages for Topic. Write a digest."
    )
    expect(
      [...container.querySelectorAll("[data-step-token]")].map(
        (el) => el.textContent
      )
    ).toEqual(["Find and read pricing pages", "Find and read pricing pages"])
    // "digest" as a plain word is not a reference.
    expect(container.textContent).toContain("Write a digest.")
  })

  it("leaves a later step's key, and code-ish words, alone", () => {
    const { container } = render(() => (
      <p>
        <GoalText text="Use notes.summary from x.gathered.pages" earlier={[]} />
      </p>
    ))
    expect(container.querySelectorAll("[data-step-token]")).toHaveLength(0)
    expect(container.textContent).toBe(
      "Use notes.summary from x.gathered.pages"
    )
  })
})
