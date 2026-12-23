import { marked, type Token, type Tokens } from "marked"
import { For } from "solid-js"
import type { JSX } from "@solidjs/web"

// The current Terms of Service, Markdown from the backend, rendered on the
// server for the consent step (DITTO-2792). The app's MarkdownRenderer needs a
// DOM and the app's providers, so this renders marked's tokens as elements
// instead: every piece of text is escaped by JSX, raw HTML is shown as text
// and never parsed, and only http(s) and mailto links are links.

const SAFE_LINK = /^(?:https?:|mailto:)/i

function Inline(props: { tokens: Token[] | undefined }) {
  return <For each={props.tokens ?? []}>{(token) => inlineToken(token)}</For>
}

function inlineToken(token: Token): JSX.Element {
  switch (token.type) {
    case "strong":
      return (
        <strong class="font-semibold text-foreground">
          <Inline tokens={(token as Tokens.Strong).tokens} />
        </strong>
      )
    case "em":
      return (
        <em>
          <Inline tokens={(token as Tokens.Em).tokens} />
        </em>
      )
    case "del":
      return (
        <del>
          <Inline tokens={(token as Tokens.Del).tokens} />
        </del>
      )
    case "codespan":
      return <code>{(token as Tokens.Codespan).text}</code>
    case "br":
      return <br />
    case "link": {
      const link = token as Tokens.Link
      return SAFE_LINK.test(link.href) ? (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          class="text-foreground underline underline-offset-4"
        >
          <Inline tokens={link.tokens} />
        </a>
      ) : (
        <Inline tokens={link.tokens} />
      )
    }
    case "text": {
      const text = token as Tokens.Text
      return text.tokens ? <Inline tokens={text.tokens} /> : text.text
    }
    case "escape":
      return (token as Tokens.Escape).text
    default:
      // Inline HTML and anything unrecognised: its source, as text.
      return token.raw
  }
}

function Blocks(props: { tokens: Token[] | undefined }) {
  return <For each={props.tokens ?? []}>{(token) => blockToken(token)}</For>
}

function blockToken(token: Token): JSX.Element {
  switch (token.type) {
    case "space":
      return null
    case "heading": {
      const heading = token as Tokens.Heading
      const children = <Inline tokens={heading.tokens} />
      // The page's own heading is an h1; the Terms' sections sit below it.
      if (heading.depth <= 1)
        return <h2 class="text-sm font-semibold text-foreground">{children}</h2>
      if (heading.depth === 2)
        return <h3 class="text-sm font-semibold text-foreground">{children}</h3>
      return <h4 class="text-sm font-medium text-foreground">{children}</h4>
    }
    case "paragraph":
      return (
        <p>
          <Inline tokens={(token as Tokens.Paragraph).tokens} />
        </p>
      )
    case "list": {
      const list = token as Tokens.List
      const items = (
        <For each={list.items}>
          {(item) => (
            <li class="space-y-1">
              <Blocks tokens={item.tokens} />
            </li>
          )}
        </For>
      )
      return list.ordered ? (
        <ol
          class="list-decimal space-y-1 pl-5"
          start={typeof list.start === "number" ? list.start : undefined}
        >
          {items}
        </ol>
      ) : (
        <ul class="list-disc space-y-1 pl-5">{items}</ul>
      )
    }
    case "blockquote":
      return (
        <blockquote class="space-y-2 border-l-2 border-border pl-3">
          <Blocks tokens={(token as Tokens.Blockquote).tokens} />
        </blockquote>
      )
    case "code":
      return (
        <pre class="overflow-x-auto whitespace-pre-wrap">
          <code>{(token as Tokens.Code).text}</code>
        </pre>
      )
    case "hr":
      return <hr class="border-border" />
    case "table": {
      const table = token as Tokens.Table
      return (
        <table class="w-full border-collapse text-left">
          <thead>
            <tr>
              <For each={table.header}>
                {(cell) => (
                  <th class="border-b border-border py-1 pr-2 font-medium text-foreground">
                    <Inline tokens={cell.tokens} />
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={table.rows}>
              {(row) => (
                <tr>
                  <For each={row}>
                    {(cell) => (
                      <td class="border-b border-border py-1 pr-2 align-top">
                        <Inline tokens={cell.tokens} />
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      )
    }
    case "text": {
      const text = token as Tokens.Text
      return <p>{text.tokens ? <Inline tokens={text.tokens} /> : text.text}</p>
    }
    default:
      // Raw HTML and anything unrecognised: its source, as text.
      return <p>{token.raw}</p>
  }
}

export default function TermsText(props: { content: string }) {
  return (
    <div
      class="space-y-3 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]"
      data-testid="auth-terms-text"
    >
      <Blocks tokens={marked.lexer(props.content)} />
    </div>
  )
}
