import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { htmlFrameDocument } from "./artifactHtmlFrame"
import { artifactDisplayKind, artifactSourceKind } from "./artifactTypes"

const PAGE = "<!DOCTYPE html><html><body><p>Concepts</p></body></html>"

describe("htmlFrameDocument", () => {
  it("adds its script after the page, so the doctype still comes first", () => {
    const doc = htmlFrameDocument(PAGE)
    expect(doc.startsWith(PAGE)).toBe(true)
    expect(doc.match(/<\/script>/g)).toHaveLength(1)
    expect(htmlFrameDocument("")).toBe("")
  })

  describe("in the frame", () => {
    const listeners: [string, EventListener][] = []
    beforeEach(() => {
      const add = window.addEventListener.bind(window)
      const spy = vi
        .spyOn(window, "addEventListener")
        .mockImplementation((type, listener) => {
          listeners.push([type, listener as EventListener])
          add(type, listener as EventListener)
        })
      const source = /<script>([\s\S]*)<\/script>$/.exec(htmlFrameDocument("x"))
      const replace = vi.fn()
      // jsdom can't navigate; the script's own `location` is replaced.
      new Function("location", source![1]!)({ replace })
      spy.mockRestore()
      replaced = replace
    })
    afterEach(() => {
      for (const [type, listener] of listeners.splice(0))
        window.removeEventListener(type, listener)
      document.body.innerHTML = ""
    })
    let replaced = vi.fn()

    const click = (html: string, selector: string) => {
      document.body.innerHTML = html
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        composed: true,
      })
      document.querySelector(selector)!.dispatchEvent(event)
      return event
    }

    it.each([
      ["a text link", '<a href="#two"><b>Two</b></a>', "b"],
      [
        "an SVG link",
        '<svg><a href="#two"><rect width="9" height="9"/></a></svg>',
        "rect",
      ],
      [
        "an older SVG link",
        '<svg><a xlink:href="#two"><rect width="9" height="9"/></a></svg>',
        "rect",
      ],
    ])("jumps within the page for %s", (_label, html, selector) => {
      expect(click(html, selector).defaultPrevented).toBe(true)
      expect(replaced).toHaveBeenCalledExactlyOnceWith("about:srcdoc#two")
    })

    it("leaves a link the page handles itself alone", () => {
      document.body.innerHTML = '<a href="#two">Two</a>'
      const link = document.querySelector("a")!
      link.addEventListener("click", (event) => event.preventDefault())
      link.click()
      expect(replaced).not.toHaveBeenCalled()
    })

    it("does not load the app for a relative link or a bare form", () => {
      expect(click('<a href="two.html">Two</a>', "a").defaultPrevented).toBe(
        true
      )
      document.body.innerHTML = "<form></form>"
      const submit = new Event("submit", { bubbles: true, cancelable: true })
      document.querySelector("form")!.dispatchEvent(submit)
      expect(submit.defaultPrevented).toBe(true)
    })

    it("opens a web link outside the frame", () => {
      click('<a href="https://ditto.example/">Site</a>', "a")
      expect(document.querySelector("a")).toHaveAttribute("target", "_blank")
      expect(document.querySelector("a")).toHaveAttribute(
        "rel",
        "noopener noreferrer"
      )
    })

    it("does nothing for a tap that is not on a link", () => {
      const event = click('<svg><rect width="9" height="9"/></svg>', "rect")
      expect(event.defaultPrevented).toBe(false)
      expect(replaced).not.toHaveBeenCalled()
    })
  })
})

describe("a page stored in a Markdown file", () => {
  const file = (path: string) =>
    ({
      artifactType: "markdown",
      contentType: "text/markdown",
      fileType: "markdown",
      path,
      title: "Concept board",
    }) as AgentArtifact

  it.each([
    ["bare", PAGE],
    ["without a doctype", '<html lang="en"><body>Hi</body></html>\n'],
    ["in a code fence", `\`\`\`html\n${PAGE}\n\`\`\``],
  ])("shows as a page when it is %s", (_label, content) => {
    expect(artifactDisplayKind(file("board.md"), { content })).toBe("html")
    expect(artifactSourceKind(file("board.md"), { content })).toBe("markdown")
  })

  it.each([
    ["prose about HTML", `Here is the page:\n\n\`\`\`html\n${PAGE}\n\`\`\``],
    ["a snippet", "```html\n<p>Hi</p>\n```"],
    ["a page with notes after it", `${PAGE}\n\nWhat do you think?`],
    ["an unfinished page", "<!DOCTYPE html><html><body><p>Con"],
  ])("stays a document for %s", (_label, content) => {
    expect(artifactDisplayKind(file("notes.md"), { content })).toBe("markdown")
  })
})
