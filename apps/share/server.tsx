import { NoHydration, renderToString } from "@solidjs/web"
import { type Env, Layout } from "./layout"
import { pages } from "./pages"

type Page = {
  [K in keyof typeof pages]: { kind: K; data: Parameters<(typeof pages)[K]>[0] }
}[keyof typeof pages]
function documentFor(p: Page, env: Env) {
  switch (p.kind) {
    case "ArtifactLinkBridge":
      return pages.ArtifactLinkBridge(p.data)
    case "Profile":
      return (
        <Layout
          profile
          env={env}
          title={p.data.DisplayName + " on Ditto"}
          description={p.data.Bio || "@" + p.data.Username + "'s Ditto profile"}
          url={p.data.BaseURL + "/@" + p.data.Username}
          appearance={p.data.Appearance}
        >
          {pages.Profile(p.data, env)}
        </Layout>
      )
    case "NotFound":
      return (
        <Layout
          env={env}
          title="Not Found - Ditto"
          description="The page you're looking for doesn't exist."
        >
          {pages.NotFound(null, env)}
        </Layout>
      )
    case "HandleUnavailable":
      return (
        <Layout
          env={env}
          title={"@" + p.data.Username + " - Ditto"}
          description="This Ditto profile is not live yet."
        >
          {pages.HandleUnavailable(p.data, env)}
        </Layout>
      )
    case "SignInRequired":
      return (
        <Layout
          env={env}
          title="Private share - Ditto"
          description="This content is shared privately on Ditto."
        >
          {pages.SignInRequired(p.data, env)}
        </Layout>
      )
    case "NoAccess":
      return (
        <Layout
          env={env}
          title="No access - Ditto"
          description="This content is shared privately on Ditto."
        >
          {pages.NoAccess(p.data)}
        </Layout>
      )
  }
  const [label, content] = (() => {
    switch (p.kind) {
      case "ArtifactMarkdown":
        return ["markdown file", pages.ArtifactMarkdown(p.data)]
      case "ArtifactImage":
        return ["image file", pages.ArtifactImage(p.data)]
      case "ArtifactPDF":
        return ["PDF file", pages.ArtifactPDF(p.data)]
      case "ArtifactHTML":
        return ["HTML document", pages.ArtifactHTML(p.data)]
      case "ArtifactDownload":
        return ["file", pages.ArtifactDownload(p.data)]
      case "ArtifactCSV":
        return ["CSV file", pages.ArtifactCSV(p.data)]
      case "ArtifactMemory":
        return ["memory", pages.ArtifactMemory(p.data)]
      case "ShareDirect":
        return [p.data.ContentType, pages.ShareDirect(p.data)]
    }
  })()
  return (
    <Layout
      env={env}
      title={p.data.Title + " - Ditto"}
      description={"Shared " + label + " on Ditto"}
      url={p.data.ShareID ? p.data.BaseURL + "/s/" + p.data.ShareID : undefined}
      image={p.kind === "ArtifactImage" ? p.data.ImageURL : undefined}
      appearance={p.data.Appearance}
      fullscreen={p.kind === "ArtifactHTML"}
    >
      {content}
    </Layout>
  )
}
export function page(payload: string) {
  const p: Page & { env: Env } = JSON.parse(payload)
  const html = renderToString(
    () => <NoHydration>{documentFor(p, p.env)}</NoHydration>,
    { noScripts: true }
  )
  // Keep Cloudflare email rewriting away from the parser-time iframe controller.
  if (p.kind === "ArtifactHTML")
    return (
      "<!DOCTYPE html>" +
      html
        .replace(
          '<body class="artifact-page">',
          '<body class="artifact-page"><!--email_off-->'
        )
        .replace("</body>", "<!--/email_off--></body>")
    )
  return p.kind === "ArtifactLinkBridge" ? html : "<!DOCTYPE html>" + html
}
