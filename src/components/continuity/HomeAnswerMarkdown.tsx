import { createMemo } from "solid-js"
import { Marked } from "marked"
import DOMPurify from "dompurify"
import { useDesktopExternalLink } from "@/hooks/useDesktopExternalLink"

// Cards support prose, tables and code, never embedded media or generated UI.
// Source images and actions remain resolved by the typed card renderer.
const markdown = new Marked({ gfm: true, breaks: true })
const tags = [
  "p",
  "br",
  "strong",
  "em",
  "del",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "hr",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]

export function HomeAnswerMarkdown(props: { text: string }) {
  const followDesktopLink = useDesktopExternalLink()
  const html = createMemo(() => {
    const clean = DOMPurify.sanitize(
      markdown.parse(props.text, { async: false }),
      {
        RETURN_DOM: true,
        ALLOWED_TAGS: tags,
        ALLOWED_ATTR: ["href", "title", "start"],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
        ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
      }
    )
    if (!(clean instanceof Element)) return ""
    for (const link of clean.querySelectorAll("a[href]")) {
      link.setAttribute("target", "_blank")
      link.setAttribute("rel", "noopener noreferrer")
    }
    return clean.innerHTML
  })
  return (
    <div
      class="min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere] [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_h1]:mt-4 [&_h2]:mt-3 [&_h3]:mt-3 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_strong]:font-semibold [&_a]:underline [&_a]:underline-offset-2 [&_a]:break-words [&_a:focus-visible]:outline-2 [&_pre]:my-3 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-black/5 [&_pre]:p-3 [&_code]:font-mono [&_code]:text-[0.92em] [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-current/30 [&_blockquote]:pl-3 [&_table]:my-3 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:[overflow-wrap:normal] [&_th]:border [&_th]:border-current/20 [&_th]:p-2 [&_th]:min-w-24 [&_th]:text-left [&_td]:border [&_td]:border-current/20 [&_td]:p-2 [&_td]:min-w-24 [&_hr]:my-3 [&_hr]:border-current/20"
      innerHTML={html()}
      onClick={followDesktopLink}
      onAuxClick={followDesktopLink}
    />
  )
}
