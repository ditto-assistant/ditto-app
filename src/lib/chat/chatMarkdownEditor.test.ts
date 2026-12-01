import { describe, expect, it } from "vitest"
import type { ComposerContextMention } from "@/lib/contextMentions"
import {
  handleMarkdownEnter,
  handleMarkdownFormatShortcut,
  handleMarkdownTab,
  hasMarkdownSyntax,
  parseListLine,
  reconcileMarkdownDocument,
} from "@/lib/chat/chatMarkdownEditor"

describe("chatMarkdownEditor", () => {
  describe("bullet and numbered list detection", () => {
    it("starts a bullet list item only after the space in '- '", () => {
      expect(parseListLine("-", 1)).toBeNull()
      expect(parseListLine("-item", 5)).toBeNull()
      const bullet = parseListLine("- ", 2)
      expect(bullet).not.toBeNull()
      expect(bullet?.kind).toBe("bullet")
      expect(bullet?.marker).toBe("-")
      expect(bullet?.isEmpty).toBe(true)
      expect(bullet?.contentStart).toBe(2)
      expect(hasMarkdownSyntax("- ")).toBe(true)
      expect(hasMarkdownSyntax("-")).toBe(false)
    })

    it("detects indented bullet items and numbered list items", () => {
      const nested = parseListLine("  - nested item", 15)
      expect(nested?.kind).toBe("bullet")
      expect(nested?.indent).toBe("  ")
      expect(nested?.indentLevel).toBe(1)
      expect(nested?.isEmpty).toBe(false)

      const ordered = parseListLine("1. First step", 13)
      expect(ordered?.kind).toBe("ordered")
      expect(ordered?.orderNumber).toBe(1)
      expect(ordered?.marker).toBe("1.")
      expect(ordered?.content).toBe("First step")
      expect(hasMarkdownSyntax("1. First step")).toBe(true)
    })
  })

  describe("Shift+Enter continuation and Enter list exit", () => {
    it("continues the bullet on Shift+Enter without retyping '- '", () => {
      const res = handleMarkdownEnter({
        value: "- Buy milk",
        selectionStart: 10,
        selectionEnd: 10,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "- Buy milk\n- ",
        selectionStart: 13,
        selectionEnd: 13,
        action: "continue-list",
      })
    })

    it("preserves indentation and splits mid-line on Shift+Enter", () => {
      const res = handleMarkdownEnter({
        value: "- Top\n  - Buy milk",
        selectionStart: 13,
        selectionEnd: 13,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "- Top\n  - Buy\n  -  milk",
        selectionStart: 18,
        selectionEnd: 18,
        action: "continue-list",
      })
    })

    it("exits the list when pressing Enter on an empty bullet (in send and newline modes)", () => {
      for (const enterKeyBehavior of ["send", "newline"] as const) {
        const res = handleMarkdownEnter({
          value: "- Item 1\n- ",
          selectionStart: 11,
          selectionEnd: 11,
          shiftKey: false,
          enterKeyBehavior,
          isMobile: false,
        })
        expect(res).toEqual({
          value: "- Item 1\n",
          selectionStart: 9,
          selectionEnd: 9,
          action: "exit-list",
        })
      }
    })

    it("exits a single empty bullet at the start of the composer even if caret is inside the marker", () => {
      for (const pos of [0, 1, 2]) {
        const res = handleMarkdownEnter({
          value: "- ",
          selectionStart: pos,
          selectionEnd: pos,
          shiftKey: false,
          enterKeyBehavior: "send",
          isMobile: false,
        })
        expect(res).toEqual({
          value: "",
          selectionStart: 0,
          selectionEnd: 0,
          action: "exit-list",
        })
      }
    })

    it("allows plain Enter on a non-empty bullet in send mode to submit", () => {
      const res = handleMarkdownEnter({
        value: "- Ready to send",
        selectionStart: 15,
        selectionEnd: 15,
        shiftKey: false,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toBeNull()
    })

    it("continues numbered lists with incremented numbers and renumbers following siblings", () => {
      const res = handleMarkdownEnter({
        value: "1. First\n2. Third",
        selectionStart: 8,
        selectionEnd: 8,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "1. First\n2. \n3. Third",
        selectionStart: 12,
        selectionEnd: 12,
        action: "continue-list",
      })
    })

    it("exits an empty numbered list item on Enter and renumbers following siblings", () => {
      const res = handleMarkdownEnter({
        value: "1. First\n2. ",
        selectionStart: 12,
        selectionEnd: 12,
        shiftKey: false,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "1. First\n",
        selectionStart: 9,
        selectionEnd: 9,
        action: "exit-list",
      })

      const withTrailing = handleMarkdownEnter({
        value: "1. a\n2. \n3. b",
        selectionStart: 8,
        selectionEnd: 8,
        shiftKey: false,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      // Exiting leaves a blank plain-text line at caret; the following ordered
      // list after the blank line restarts cleanly at 1.
      expect(withTrailing).toEqual({
        value: "1. a\n\n1. b",
        selectionStart: 5,
        selectionEnd: 5,
        action: "exit-list",
      })
    })

    it("keeps list markers intact when Shift+Enter is pressed inside the marker", () => {
      const res = handleMarkdownEnter({
        value: "1. a",
        selectionStart: 1,
        selectionEnd: 1,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "\n1. a",
        selectionStart: 1,
        selectionEnd: 1,
        action: "continue-list",
      })

      // Non-collapsed selection covering the marker replaces with a bare newline
      const selectedMarker = handleMarkdownEnter({
        value: "1. hello",
        selectionStart: 0,
        selectionEnd: 2,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(selectedMarker).toEqual({
        value: "\n hello",
        selectionStart: 1,
        selectionEnd: 1,
        action: "continue-list",
      })
    })

    it("renumbers same-level ordered siblings across nested sub-items", () => {
      const res = handleMarkdownEnter({
        value: "1. a\n2. b\n  1. c\n3. d",
        selectionStart: 9,
        selectionEnd: 9,
        shiftKey: true,
        enterKeyBehavior: "send",
        isMobile: false,
      })
      expect(res).toEqual({
        value: "1. a\n2. b\n3. \n  1. c\n4. d",
        selectionStart: 13,
        selectionEnd: 13,
        action: "continue-list",
      })
    })
  })

  describe("Tab indent and Shift+Tab outdent", () => {
    it("indents a bullet item on Tab and outdents it on Shift+Tab", () => {
      const indented = handleMarkdownTab({
        value: "- First\n- Second",
        selectionStart: 16,
        selectionEnd: 16,
        shiftKey: false,
      })
      expect(indented).toEqual({
        value: "- First\n  - Second",
        selectionStart: 18,
        selectionEnd: 18,
        action: "indent-list",
      })

      const outdented = handleMarkdownTab({
        value: indented!.value,
        selectionStart: indented!.selectionStart,
        selectionEnd: indented!.selectionEnd,
        shiftKey: true,
      })
      expect(outdented).toEqual({
        value: "- First\n- Second",
        selectionStart: 16,
        selectionEnd: 16,
        action: "outdent-list",
      })
    })

    it("indents and outdents multi-line list selections together", () => {
      const indented = handleMarkdownTab({
        value: "- One\n- Two\n- Three",
        selectionStart: 2,
        selectionEnd: 11,
        shiftKey: false,
      })
      expect(indented?.value).toBe("  - One\n  - Two\n- Three")
      expect(indented?.selectionStart).toBe(4)
      expect(indented?.selectionEnd).toBe(15)

      const outdented = handleMarkdownTab({
        value: indented!.value,
        selectionStart: indented!.selectionStart,
        selectionEnd: indented!.selectionEnd,
        shiftKey: true,
      })
      expect(outdented?.value).toBe("- One\n- Two\n- Three")
      expect(outdented?.selectionStart).toBe(2)
      expect(outdented?.selectionEnd).toBe(11)
    })

    it("returns null on non-list lines or no-op outdents so Tab focus navigation is not trapped", () => {
      expect(
        handleMarkdownTab({
          value: "Just plain text",
          selectionStart: 5,
          selectionEnd: 5,
          shiftKey: false,
        })
      ).toBeNull()
      expect(
        handleMarkdownTab({
          value: "- Top-level bullet",
          selectionStart: 5,
          selectionEnd: 5,
          shiftKey: true,
        })
      ).toBeNull()
    })
  })

  describe("markdown formatting shortcuts", () => {
    it("toggles bold, italic, and inline code on selected text", () => {
      const bold = handleMarkdownFormatShortcut({
        value: "hello world",
        selectionStart: 6,
        selectionEnd: 11,
        key: "b",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(bold).toEqual({
        value: "hello **world**",
        selectionStart: 8,
        selectionEnd: 13,
        action: "format-bold",
      })

      // Pressing Cmd/Ctrl+B again unwraps bold cleanly
      const unbold = handleMarkdownFormatShortcut({
        value: bold!.value,
        selectionStart: bold!.selectionStart,
        selectionEnd: bold!.selectionEnd,
        key: "b",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(unbold?.value).toBe("hello world")
      expect(unbold?.selectionStart).toBe(6)
      expect(unbold?.selectionEnd).toBe(11)

      // Adding italic inside bold produces ***world***, not stripping bold
      const boldItalic = handleMarkdownFormatShortcut({
        value: bold!.value,
        selectionStart: bold!.selectionStart,
        selectionEnd: bold!.selectionEnd,
        key: "i",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(boldItalic?.value).toBe("hello ***world***")

      // Inline code via Cmd/Ctrl+E and Cmd/Ctrl+`
      const codeE = handleMarkdownFormatShortcut({
        value: "run ls",
        selectionStart: 4,
        selectionEnd: 6,
        key: "e",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(codeE?.value).toBe("run `ls`")

      const uncodeTick = handleMarkdownFormatShortcut({
        value: codeE!.value,
        selectionStart: codeE!.selectionStart,
        selectionEnd: codeE!.selectionEnd,
        key: "`",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(uncodeTick?.value).toBe("run ls")

      // Collapsed caret inside empty bold delimiters (**|**) + Cmd+I switches to empty italic (*|*)
      const italicFromEmptyBold = handleMarkdownFormatShortcut({
        value: "****",
        selectionStart: 2,
        selectionEnd: 2,
        key: "i",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(italicFromEmptyBold).toEqual({
        value: "**",
        selectionStart: 1,
        selectionEnd: 1,
        action: "format-italic",
      })

      // Collapsed caret inside empty italic (*|*) or code (`|`) + Cmd+B replaces instead of nesting
      const boldFromEmptyItalic = handleMarkdownFormatShortcut({
        value: "a ** b",
        selectionStart: 3,
        selectionEnd: 3,
        key: "b",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(boldFromEmptyItalic).toEqual({
        value: "a **** b",
        selectionStart: 4,
        selectionEnd: 4,
        action: "format-bold",
      })

      const boldFromEmptyCode = handleMarkdownFormatShortcut({
        value: "a `` b",
        selectionStart: 3,
        selectionEnd: 3,
        key: "b",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(boldFromEmptyCode).toEqual({
        value: "a **** b",
        selectionStart: 4,
        selectionEnd: 4,
        action: "format-bold",
      })

      // Multi-span selections must not strip only the outer delimiters and corrupt the interior
      const multiCode = handleMarkdownFormatShortcut({
        value: "`a` and `b`",
        selectionStart: 0,
        selectionEnd: 11,
        key: "e",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(multiCode?.value).toBe("``a` and `b``")

      const multiBold = handleMarkdownFormatShortcut({
        value: "**a** x **b**",
        selectionStart: 0,
        selectionEnd: 13,
        key: "b",
        modKey: true,
        shiftKey: false,
        altKey: false,
      })
      expect(multiBold?.value).toBe("****a** x **b****")
    })

    it("toggles bullet and numbered list shortcuts", () => {
      const bulleted = handleMarkdownFormatShortcut({
        value: "Alpha\nBeta",
        selectionStart: 0,
        selectionEnd: 10,
        key: "8",
        modKey: true,
        shiftKey: true,
        altKey: false,
      })
      expect(bulleted?.value).toBe("- Alpha\n- Beta")

      const numbered = handleMarkdownFormatShortcut({
        value: bulleted!.value,
        selectionStart: 0,
        selectionEnd: bulleted!.value.length,
        key: "7",
        modKey: true,
        shiftKey: true,
        altKey: false,
      })
      expect(numbered?.value).toBe("1. Alpha\n2. Beta")

      // Blank lines inside a selected list stay untouched and do not block toggling off
      const strippedWithBlank = handleMarkdownFormatShortcut({
        value: "- a\n\n- b",
        selectionStart: 0,
        selectionEnd: 8,
        key: "8",
        modKey: true,
        shiftKey: true,
        altKey: false,
      })
      expect(strippedWithBlank?.value).toBe("a\n\nb")
    })
  })

  describe("incremental line reconciliation for long messages", () => {
    it("re-parses only the single edited line on a 500-line document and preserves untouched line identities", () => {
      const mention: ComposerContextMention = {
        displayToken: "@Research Agent",
        mention: {
          type: "agent",
          id: "agent-1",
          token: "@agent:research-agent--agent-1",
        },
      }
      const initialLines = Array.from(
        { length: 500 },
        (_, i) => `- Item ${i + 1} with **bold** and \`code_${i}\``
      )
      initialLines[10] = "- Ask @Research Agent about *roadmap*"

      const doc1 = reconcileMarkdownDocument(null, initialLines.join("\n"), [
        mention,
      ])
      expect(doc1.lines).toHaveLength(500)
      expect(doc1.parsedLineCount).toBe(500)

      // Edit only line 250
      const editedLines = [...initialLines]
      editedLines[250] = "- Item 251 updated with **bold** and `code_250`"
      const doc2 = reconcileMarkdownDocument(doc1, editedLines.join("\n"), [
        mention,
      ])

      expect(doc2.parsedLineCount).toBe(1)
      expect(doc2.lines[250]!.id).toBe(doc1.lines[250]!.id)
      // Every untouched line keeps the exact same object reference
      for (let i = 0; i < 500; i += 1) {
        if (i === 250) continue
        expect(doc2.lines[i]).toBe(doc1.lines[i])
      }
      // Mention on line 10 stays parsed as a mention token inside the bullet
      expect(
        doc2.lines[10]!.tokens.some(
          (t) => t.kind === "mention" && t.text === "@Research Agent"
        )
      ).toBe(true)
    })

    it("keeps snake_case identifiers literal and never splits mention tokens with underscores", () => {
      const fileMention: ComposerContextMention = {
        displayToken: "@my_report_final.md",
        mention: {
          type: "artifact",
          id: "file-1",
          token: "@file:my_report_final.md--file-1",
        },
      }
      const doc = reconcileMarkdownDocument(
        null,
        "- Review @my_report_final.md and check snake_case_var",
        [fileMention]
      )
      const tokens = doc.lines[0]!.tokens
      expect(tokens.find((t) => t.kind === "mention")?.text).toBe(
        "@my_report_final.md"
      )
      expect(tokens.some((t) => t.kind === "italic")).toBe(false)
    })
  })
})
