/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it } from "vitest"
import type { TodoSource } from "@/api/todos"
import { SourceBody } from "./TodoSource"

afterEach(cleanup)

it("opens addresses in a new tab and leaves the rest as text", () => {
  const text = "see https://example.com/page.\njavascript:alert(1) <b>x</b>"
  const { container } = render(() => <SourceBody text={text} />)
  const links = screen.getAllByRole("link")
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "https://example.com/page",
  ])
  expect(links[0].getAttribute("target")).toBe("_blank")
  expect(links[0].getAttribute("rel")).toBe("noopener noreferrer")
  expect(container.textContent).toBe(text)
})

it("follows an edit", () => {
  const [text, setText] = createSignal("https://a.com/1")
  const { container } = render(() => <SourceBody text={text()} />)
  setText("now https://b.com/2 only")
  flush()
  expect(screen.getByRole("link").getAttribute("href")).toBe("https://b.com/2")
  expect(container.textContent).toBe("now https://b.com/2 only")
})

it("links an imported Jira description but not its original document", () => {
  const source = { provider: "jira" } as TodoSource
  const text =
    'See https://a.com/1\n\nOriginal Jira document (ADF)\n{"href":"https://b.com"}'
  render(() => <SourceBody text={text} source={source} />)
  expect(
    screen.getAllByRole("link").map((link) => link.getAttribute("href"))
  ).toEqual(["https://a.com/1"])
})
