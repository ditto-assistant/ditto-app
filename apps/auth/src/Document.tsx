import type { JSX } from "@solidjs/web"

/* Auth is a separate origin, so the app's saved appearance is not readable
   here. Follow the system scheme like the app's default ("system") does:
   Carbon palette, light or dark from prefers-color-scheme, set before paint.
   Without JavaScript the server-rendered light mode stays. */
const MODE_BOOTSTRAP = `(function(){var r=document.documentElement,q=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)");function s(){var m=q&&q.matches?"dark":"light";r.setAttribute("data-ditto-mode",m);r.classList.remove("light","dark");r.classList.add(m)}s();q&&q.addEventListener&&q.addEventListener("change",s)})()`

export default function Document(props: {
  clientEntry: string
  nonce?: string
  children: JSX.Element
}) {
  return (
    <html
      lang="en"
      class="light"
      data-ditto-theme="carbon"
      data-ditto-mode="light"
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="strict-origin" />
        <title>Sign in with Ditto</title>
        <script nonce={props.nonce} innerHTML={MODE_BOOTSTRAP} />
        <script type="module" src={props.clientEntry} nonce={props.nonce} />
      </head>
      <body>{props.children}</body>
    </html>
  )
}
