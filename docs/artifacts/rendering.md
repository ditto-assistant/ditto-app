# Artifact Rendering Contract

Ditto treats artifacts as durable files with a predictable primary viewer, a
small set of explicit actions, and format-specific trust boundaries.

## Markdown

Markdown artifacts target GitHub Flavored Markdown semantics for common document
features: headings, paragraphs, ordered and unordered lists, task lists,
blockquotes, fenced code blocks, inline code, links, images, tables, and
thematic breaks.

Markdown preview may render safe styled inline HTML through the shared sanitizer.
Arbitrary HTML, scripts, event handlers, and executable remote content are not
part of the Markdown contract.

Markdown export has two paths:

- Source export downloads the current Markdown source.
- PDF export should preserve readable structure for supported Markdown blocks.
  It is not required to be pixel-identical to the preview, but headings, lists,
  code, links, images, tables, and page breaks should remain understandable.

## HTML

HTML artifacts are runnable documents and apps. First-class HTML artifacts and
Markdown-wrapped HTML documents render inside a sandboxed iframe or deployed app
surface. They do not render through the Markdown preview path.

HTML artifacts can be published as apps when project metadata identifies a
deployable app target. Behind the `unified_site_publishing` flag (off by
default), HTML and Markdown artifacts also share the unified `app_domains`
model with Sites, allowing them to claim a `<name>.heyditto.app` address or
attach a custom domain directly from the file preview header. Multi-file static
sites built by Ditto Code are staged as bundles (`stage_site`) preserving
separate CSS, JS, and binary assets without inlining, and go live only after
an explicit approval card for `publish_site` (or later `attach_custom_domain`).

## PDF

Native PDF artifacts render through the PDF preview path from their stored file
URL. Native PDFs do not pass through Markdown parsing or Markdown export logic.

Markdown-to-PDF export is an explicit conversion from Markdown source into a new
downloaded PDF blob.

## Routing Invariants

- Each artifact has one primary display kind.
- Display kind and source kind are separate decisions. A `.html.md` artifact
  displays as HTML but keeps Markdown source actions, such as source download
  and Markdown-to-PDF export.
- HTML-wrapped documents take precedence over Markdown display.
- Native PDFs take precedence over generic external-file fallback.
- Markdown actions are available only for Markdown-readable artifacts.
- Image and audio detection may use attachment metadata when the artifact itself
  is a generic attachment.
- Unknown artifacts with a URL fall back to an external-file opener.
