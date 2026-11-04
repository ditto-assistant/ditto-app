import type { JSX } from "@solidjs/web"

export default function Document(props: {
  clientEntry: string
  nonce?: string
  children: JSX.Element
}) {
  return (
    <html lang="en" data-ditto-theme="carbon" data-ditto-mode="light">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="strict-origin" />
        <title>Sign in with Ditto</title>
        <script type="module" src={props.clientEntry} nonce={props.nonce} />
      </head>
      <body>{props.children}</body>
    </html>
  )
}
