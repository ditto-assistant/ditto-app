import { getRequestEvent, renderToStream } from "@solidjs/web"
import App from "./App"
import Document from "./Document"
import type { AuthPageData } from "./contracts"

export function render(_request: Request, context: { nonce?: string } = {}) {
  const event = getRequestEvent()
  const page = event?.locals.authPage as AuthPageData | undefined
  if (!page) throw new Error("Auth page was not prepared")
  return renderToStream(
    () => (
      <Document page={page}>
        <App page={page} />
      </Document>
    ),
    { nonce: context.nonce }
  )
}
