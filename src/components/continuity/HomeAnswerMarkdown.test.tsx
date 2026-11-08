import { render, screen } from "@solidjs/testing-library"
import { expect, it } from "vitest"
import { HomeAnswerMarkdown } from "./HomeAnswerMarkdown"

it("renders headings, emphasis, lists, tables and fenced code as card content", () => {
  const { container } = render(() => (
    <HomeAnswerMarkdown
      text={
        "## Priorities\n\n- **Ship** the fix\n- Review results\n\n| Task | Status |\n| --- | --- |\n| QA | Ready |\n\n```js\nconst x = 1\n```\n\n[Source](https://example.test/source)"
      }
    />
  ))
  expect(
    screen.getByRole("heading", { name: "Priorities" })
  ).toBeInTheDocument()
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  expect(container.querySelector("strong")).toHaveTextContent("Ship")
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "target",
    "_blank"
  )
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "rel",
    "noopener noreferrer"
  )
  expect(screen.getByRole("table")).toHaveTextContent("QA")
  expect(container.querySelector("pre code")).toHaveTextContent("const x = 1")
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    "https://example.test/source"
  )
})

it("does not execute generated markup, load remote images or keep unsafe links", () => {
  const { container } = render(() => (
    <HomeAnswerMarkdown
      text={
        '![tracking](https://example.test/pixel)\n<script>alert(1)</script><img src=x onerror=alert(1)><iframe src="https://example.test"></iframe><input autofocus>\n[bad](javascript:alert%281%29) <a href="data:text/html,x" onclick="alert(1)">data</a>'
      }
    />
  ))
  expect(
    container.querySelector("img,script,iframe,input,[onclick],[onerror]")
  ).toBeNull()
  expect(container.querySelectorAll("a[href]")).toHaveLength(0)
})
