import { describe, expect, it } from "vitest"
import { extractPythonCode, tokenizePython } from "./ExecutePythonTool"

describe("tokenizePython", () => {
  it("losslessly reconstructs the original source", () => {
    const code = "x = 2 ** 10  # power\nprint(x)\n'hi'"
    const joined = tokenizePython(code)
      .map((t) => t.text)
      .join("")
    expect(joined).toBe(code)
  })

  it("classifies keywords, builtins, strings, numbers, and comments", () => {
    const tokens = tokenizePython("def f():\n    return len('ab') + 42  # note")
    const find = (text: string) => tokens.find((t) => t.text === text)
    expect(find("def")?.cls).toContain("violet")
    expect(find("return")?.cls).toContain("violet")
    expect(find("len")?.cls).toContain("sky")
    expect(find("'ab'")?.cls).toContain("emerald")
    expect(find("42")?.cls).toContain("amber")
    expect(find("# note")?.cls).toContain("muted-foreground")
  })

  it("does not highlight ordinary identifiers", () => {
    const tokens = tokenizePython("answer = 1")
    expect(tokens.find((t) => t.text === "answer")?.cls).toBeUndefined()
  })
})

describe("extractPythonCode", () => {
  it("parses the code field from complete argument JSON", () => {
    expect(extractPythonCode('{"code": "print(1)"}')).toBe("print(1)")
  })

  it("handles escaped newlines and quotes", () => {
    expect(extractPythonCode('{"code": "a = \\"x\\"\\nprint(a)"}')).toBe(
      'a = "x"\nprint(a)'
    )
  })

  it("recovers a best-effort snippet from partial streaming JSON", () => {
    expect(extractPythonCode('{"code": "print(2 + ')).toBe("print(2 + ")
  })

  it("returns empty string for missing input", () => {
    expect(extractPythonCode(undefined)).toBe("")
    expect(extractPythonCode("")).toBe("")
  })
})
