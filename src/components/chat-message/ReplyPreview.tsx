import type { JSX } from "@solidjs/web"
import { Lexer, type Token } from "marked"
import { TypedTextTokenizer } from "@/lib/typedMarkdown"

function renderInline(tokens: Token[]): JSX.Element {
  return tokens.map((token) => {
    const children = () =>
      "tokens" in token && token.tokens ? renderInline(token.tokens) : token.raw
    switch (token.type) {
      case "strong":
        return <strong>{children()}</strong>
      case "em":
        return <em>{children()}</em>
      case "del":
        return <del>{children()}</del>
      case "codespan":
        return <code>{token.text}</code>
      // The quote itself is a jump button. Keep labels without embedding
      // interactive links or fetching images inside it.
      case "link":
      case "image":
        return children()
      case "escape":
        return token.text
      case "br":
        return " "
      default:
        return token.raw
    }
  })
}

/** `typed`: the quoted text came from the message box, so it reads as it did there. */
export function ReplyPreview(props: { text: string; typed?: boolean }) {
  return (
    <>
      {renderInline(
        Lexer.lexInline(props.text, {
          gfm: true,
          ...(props.typed ? { tokenizer: new TypedTextTokenizer() } : {}),
        })
      )}
    </>
  )
}
