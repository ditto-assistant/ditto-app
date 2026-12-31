import { describe, expect, it } from "vitest"
import { plainText } from "./plainText"

describe("plainText", () => {
  it("reads a markdown result as one line of words", () => {
    expect(
      plainText(
        "### Dinners for the coming week\n- **Mon:** Sheet-pan chicken\n- **Tue:** [Quesadillas](https://example.com)"
      )
    ).toBe(
      "Dinners for the coming week Mon: Sheet-pan chicken Tue: Quesadillas"
    )
  })

  it("reads markdown that was already flattened onto one line", () => {
    expect(
      plainText("## Briefing | 5 October - **ChatGPT (OpenAI):** launched Dots")
    ).toBe("Briefing | 5 October - ChatGPT (OpenAI): launched Dots")
  })

  it("leaves ordinary punctuation between words alone", () => {
    expect(plainText("total - **0.99**")).toBe("total - 0.99")
  })

  it("keeps a lone star or tilde between spaces, which marks nothing", () => {
    expect(
      plainText(
        "step 1 (Step 1) failed: SyntaxError: Unexpected token * (line 2, column 14)"
      )
    ).toBe(
      "step 1 (Step 1) failed: SyntaxError: Unexpected token * (line 2, column 14)"
    )
    expect(plainText("Unexpected token *")).toBe("Unexpected token *")
    expect(plainText("takes ~ 5 min for 2 * *three*")).toBe(
      "takes ~ 5 min for 2 * three"
    )
    expect(plainText("* one\n* **two**")).toBe("one two")
  })

  it("drops code fences, closed or cut off, and keeps the words around them", () => {
    expect(plainText("Done.\n```js\nlet a = 1\n```\nNext")).toBe("Done. Next")
    expect(plainText('Here it is:\n```json\n{"a":')).toBe("Here it is:")
  })

  it("reduces a link whose address has parentheses to its text", () => {
    expect(
      plainText("See [wiki](https://en.wikipedia.org/wiki/A_(b)) for more")
    ).toBe("See wiki for more")
  })

  it("drops quote marks, rules and heading underlines", () => {
    expect(plainText("### Heading\n---\nBody")).toBe("Heading Body")
    expect(plainText("Title\n=====\n> quoted words")).toBe("Title quoted words")
  })

  it("keeps a name's underscores and a hash in the middle of a sentence", () => {
    expect(plainText("Set `my_var_name` to _true_")).toBe(
      "Set my_var_name to true"
    )
    expect(plainText("Passed checks # for build 12")).toBe(
      "Passed checks # for build 12"
    )
    expect(plainText("One each night. ### Shopping list")).toBe(
      "One each night. Shopping list"
    )
  })

  it("never cuts a character in half", () => {
    const cut = plainText("😀".repeat(10), 5)
    expect(cut).toBe("😀😀…")
  })

  it("cuts on a word and says it was cut", () => {
    const cut = plainText("word ".repeat(80), 40)
    expect(cut.length).toBeLessThanOrEqual(41)
    expect(cut.endsWith("…")).toBe(true)
  })
  it("reads display and inline math as text, not TeX source (DITTO-1792)", () => {
    expect(
      plainText(
        "Render this: $$\\int_0^1 x^2 dx = \\frac{1}{3}$$ and inline \\(e^{i\\pi}+1=0\\)"
      )
    ).toBe("Render this: ∫₀¹ x² dx = 1/3 and inline e^(iπ)+1=0")
    expect(plainText("Area is $\\pi r^2$ and \\[a_1 * b_2\\]")).toBe(
      "Area is π r² and a₁ * b₂"
    )
  })

  it("leaves prices written with dollar signs alone", () => {
    expect(plainText("It costs $5 and $10, or $5-$10 in bulk.")).toBe(
      "It costs $5 and $10, or $5-$10 in bulk."
    )
  })
  it("keeps literal private-use characters, inline code and escaped brackets", () => {
    expect(plainText("a \uE0000\uE001 b")).toBe("a \uE0000\uE001 b")
    expect(plainText("a \uE0000\uE001 and $x^2$")).toBe(
      "a \uE0000\uE001 and x²"
    )
    expect(plainText("Use `$x_1$` here")).toBe("Use $x_1$ here")
    expect(plainText("see \\[note\\] here")).toBe("see \\[note\\] here")
    expect(plainText("\\[x = 1\\]")).toBe("x = 1")
  })
  it("leaves text holding every private-use character unchanged rather than guessing a marker", () => {
    let every = ""
    for (let code = 0xe000; code <= 0xf8ff; code++)
      every += String.fromCharCode(code)
    const input = `${every} \u00000\u0000 $x$`
    expect(plainText(input, 100_000)).toBe(input)
  })
})
