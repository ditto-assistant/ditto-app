import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { ReviewFields } from "./ReviewFields"
import { valueFields } from "./approvalReview"

const t = ((text: string) => text) as Parameters<typeof valueFields>[1]

describe("ReviewFields", () => {
  it("reads askedBy and asked_by as Asked by, without any JSON", () => {
    const { container } = render(() => (
      <ReviewFields
        fields={valueFields({ asked_by: "Ana", to: ["b", "c"] }, t)}
      />
    ))
    expect(screen.getByText("Asked by")).toBeTruthy()
    expect(screen.getByText("Ana")).toBeTruthy()
    expect(container.textContent).not.toMatch(/[{}[\]"_]/)
  })

  it("writes out characters nobody could see", () => {
    render(() => (
      <ReviewFields fields={valueFields({ to: "ana\u202Emoc" }, t)} />
    ))
    expect(screen.getByText("ana[U+202E]moc")).toBeTruthy()
  })
})
