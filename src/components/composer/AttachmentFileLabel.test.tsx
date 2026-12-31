import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, expect, it } from "vitest"
import { AttachmentFileLabel } from "./AttachmentFileLabel"

afterEach(cleanup)

// DITTO-3182: the chip showed only an icon, so two files looked the same.
it.each([
  ["Q4 budget.final.xlsx", 2048, ["Q4 budget.final", ".xlsx"], "2.0 KB"],
  ["README", 12, ["README", ""], "12 B"],
  [".env", 40, [".env", ""], "40 B"],
  ["notes.final version", 700, ["notes.final version", ""], "700 B"],
])("shows the name and size of %s", (name, size, parts, label) => {
  const { container } = render(() => (
    <AttachmentFileLabel file={{ name, size }} />
  ))
  expect(container.firstElementChild).toHaveAttribute("title", name)
  expect(
    [...container.querySelectorAll(".composer-attachment-name > span")].map(
      (part) => part.textContent
    )
  ).toEqual(parts)
  expect(
    container.querySelector(".composer-attachment-size")
  ).toHaveTextContent(label)
})
