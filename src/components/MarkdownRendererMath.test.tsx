/// <reference lib="dom" />
import { render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactPreview: () => ({ isSuccess: false, data: undefined }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))
vi.mock("@/components/ArtifactMentionPreview", () => ({
  ArtifactMentionPreview: () => null,
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryShare", () => ({
  useMemoryShare: () => ({ isSuccess: false, isError: false, data: undefined }),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(() => Promise.resolve(true)),
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))

import MarkdownRenderer from "./MarkdownRenderer"
import { renderedMarkdownToPlainText } from "./chat-message/MessageActions"
import { loadMathRenderer, mathRendererReady } from "@/lib/markdownMath"

// The reply from the DITTO-1496 report, trimmed: inline \(…\), and display
// \[…\] inside a list item.
const reported = [
  "Each item has probability \\(p_i\\) of appearing.",
  "",
  "- Form \\[N=\\sum_i \\frac{p_i}{1-p_i}\\]",
].join("\n")

const renderMarkdown = (source: string, math = true) => {
  const { container } = render(() => (
    <MarkdownRenderer math={math}>{source}</MarkdownRenderer>
  ))
  return container
}

describe("math in rendered markdown (DITTO-1496)", () => {
  // Runs first, before anything has loaded KaTeX.
  it("shows math as its TeX source, delimiters intact, until KaTeX loads", () => {
    expect(mathRendererReady()).toBe(false)
    const root = renderMarkdown(reported)
    const nodes = [...root.querySelectorAll<HTMLElement>(".math-tex")]
    expect(nodes.map((n) => n.textContent)).toEqual([
      "\\(p_i\\)",
      "\\[N=\\sum_i \\frac{p_i}{1-p_i}\\]",
    ])
    expect(root.textContent).not.toContain("(p_i)")
  })

  it("typesets inline and display math with screen-reader MathML once loaded", async () => {
    await loadMathRenderer()
    const root = renderMarkdown(reported)
    await waitFor(() =>
      expect(root.querySelectorAll(".math-tex .katex")).toHaveLength(2)
    )
    const [inline, display] = [
      ...root.querySelectorAll<HTMLElement>(".math-tex"),
    ]
    expect(inline?.classList.contains("math-display")).toBe(false)
    expect(display?.classList.contains("math-display")).toBe(true)
    expect(display?.closest("li")).not.toBeNull()
    // MathML survives the sanitizer, with the TeX as its annotation.
    expect(inline?.querySelector("math annotation")?.textContent).toBe("p_i")
    expect(root.querySelector(".math-pending")).toBeNull()
  })

  it("typesets $…$ and a $$ block, but not prices", async () => {
    await loadMathRenderer()
    const root = renderMarkdown(
      "Euler: $e^{i\\pi}+1=0$. It costs $5 and $10 today.\n\n$$\na^2+b^2=c^2\n$$"
    )
    await waitFor(() =>
      expect(root.querySelectorAll(".math-tex .katex")).toHaveLength(2)
    )
    expect(
      [...root.querySelectorAll<HTMLElement>(".math-tex")].map(
        (n) => n.dataset.tex
      )
    ).toEqual(["$e^{i\\pi}+1=0$", "$$\na^2+b^2=c^2\n$$"])
    expect(root.textContent).toContain("It costs $5 and $10 today.")
  })

  it("leaves CommonMark escapes alone where math is off (documents)", async () => {
    await loadMathRenderer()
    // The artifact editor writes a literal "(v2)" as "\\(v2\\)".
    const root = renderMarkdown(
      "[release \\(v2\\)](https://example.com) and $5",
      false
    )
    expect(root.querySelector(".math-tex")).toBeNull()
    expect(root.querySelector("a")?.textContent).toBe("release (v2)")
  })

  it("never treats code as math", async () => {
    await loadMathRenderer()
    const root = renderMarkdown(
      "Inline `\\(x\\)` and `$y$`.\n\n```\n\\[z\\] and $w$\n```"
    )
    expect(root.querySelector(".math-tex")).toBeNull()
    const code = [...root.querySelectorAll("code")].map((c) => c.textContent)
    expect(code).toContain("\\(x\\)")
    expect(code).toContain("$y$")
    expect(code.some((c) => c?.includes("\\[z\\] and $w$"))).toBe(true)
  })

  it("keeps an unclosed delimiter as written while a reply streams", async () => {
    await loadMathRenderer()
    const root = renderMarkdown("The chance \\(p_i of")
    expect(root.querySelector(".math-tex")).toBeNull()
    expect(root.textContent).toContain("\\(p_i of")
  })

  it("renders untrusted TeX inertly", async () => {
    await loadMathRenderer()
    const root = renderMarkdown(
      "\\(\\href{javascript:alert(1)}{x}\\) and \\(<img src=x onerror=alert(1)>\\)"
    )
    await waitFor(() =>
      expect(root.querySelectorAll(".math-tex")).toHaveLength(2)
    )
    expect(root.querySelector("a[href^='javascript']")).toBeNull()
    expect(root.querySelector("img")).toBeNull()
    expect(root.querySelector("[onerror], script, annotation-xml")).toBeNull()
  })

  it("copies math as the TeX it was written in", async () => {
    await loadMathRenderer()
    const root = renderMarkdown(reported)
    await waitFor(() =>
      expect(root.querySelectorAll(".math-tex .katex")).toHaveLength(2)
    )
    const text = renderedMarkdownToPlainText(
      root.firstElementChild as HTMLElement
    )
    expect(text).toContain("probability \\(p_i\\) of appearing")
    expect(text).toContain("\\[N=\\sum_i \\frac{p_i}{1-p_i}\\]")
    expect(text).not.toMatch(/p_ip_i|pi​/)
  })
})
