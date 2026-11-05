import { type CSPNonce, getRequestEvent, renderToStream } from "@solidjs/web"
import manifest from "virtual:solid-manifest"
import App from "./App"
import Document from "./Document"
import type { AuthPageData } from "./contracts"

export function render(
  _request: Request,
  context: { clientEntry?: string; nonce?: CSPNonce } = {}
) {
  const event = getRequestEvent()
  const page = event?.locals.authPage as AuthPageData | undefined
  if (!page) throw new Error("Auth page was not prepared")
  return renderToStream(
    () => (
      <Document
        clientEntry={context.clientEntry || "/src/entry-client.tsx"}
        nonce={
          typeof context.nonce === "string"
            ? context.nonce
            : context.nonce?.script || undefined
        }
      >
        <App page={page} />
      </Document>
    ),
    { manifest, nonce: context.nonce }
  )
}
