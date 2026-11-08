import type { JSX } from "@solidjs/web"

/* Auth is always dark (DITTO-2489): the app's Carbon palette in dark mode,
   rendered on the server so there is no light flash and no script involved.
   Auth is a separate origin, so the app's saved appearance is not readable
   here anyway; every page (sign-in, consent, errors) shares this document. */

export default function Document(props: {
  clientEntry: string
  nonce?: string
  children: JSX.Element
}) {
  return (
    <html
      lang="en"
      class="dark"
      data-ditto-theme="carbon"
      data-ditto-mode="dark"
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="strict-origin" />
        <title>Sign in with Ditto</title>
        <meta name="color-scheme" content="dark" />
        <script type="module" src={props.clientEntry} nonce={props.nonce} />
      </head>
      <body>{props.children}</body>
    </html>
  )
}
