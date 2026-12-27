import WordmarkOutline from "../../src/components/brand/WordmarkOutline"
import type { JSX } from "@solidjs/web"
import type { PageAppearance } from "./data"

export interface Env {
  app: string
  graph: string
  css: string
  client: string
  signedIn: boolean
}
export function safeURL(value: string) {
  return /^(https?:\/\/|\/[^/\\])/.test(value) &&
    Array.from(value).every((char) => char.charCodeAt(0) >= 32)
    ? value
    : "#"
}
// JSON script tags are raw text, even for inert MIME types.
export function jsonScript(id: string, value: unknown) {
  return (
    <script
      id={id}
      type="application/json"
      innerHTML={JSON.stringify(value).replaceAll("<", "\\u003c")}
    />
  )
}

export function Layout(props: {
  env: Env
  title: string
  description: string
  url?: string
  image?: string
  appearance?: PageAppearance
  profile?: boolean
  fullscreen?: boolean
  children: JSX.Element
}) {
  const { env, title, description, url, image, appearance } = props
  const theme = appearance?.CustomProperties ?? {}
  const styles = [
    ...(appearance?.AccentHue && Number.isFinite(Number(appearance.AccentHue))
      ? ["--accent-hue:" + Number(appearance.AccentHue)]
      : []),
    ...Object.keys(theme)
      .filter((k) => /^--[a-z-]+$/.test(k) && /^#[\da-f]{6}$/i.test(theme[k]))
      .sort()
      .map((k) => k + ":" + theme[k]),
  ].join(";")
  return (
    <html
      lang="en"
      class={
        ["light", "sepia", "high-contrast", "custom"].includes(
          appearance?.Theme ?? ""
        )
          ? undefined
          : "dark"
      }
      data-appearance-theme={appearance?.Theme}
      style={styles ? styles + ";" : undefined}
    >
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        {url && <meta property="og:url" content={url} />}
        {image && <meta property="og:image" content={image} />}
        {image && <meta property="og:image:width" content="1200" />}
        {image && <meta property="og:image:height" content="630" />}
        {image && <meta property="og:image:alt" content={title} />}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        {image && <meta name="twitter:image" content={image} />}
        {image && <meta name="twitter:image:alt" content={title} />}
        <link rel="stylesheet" href={env.css} />
      </head>
      <body class={props.fullscreen ? "artifact-page" : "product-shell"}>
        {!props.fullscreen && (
          <header class="share-bar">
            <a href={env.app} aria-label="Ditto">
              <svg
                viewBox="0 0 3077 732"
                width="84"
                height="20"
                class="ditto-wordmark"
                aria-hidden="true"
              >
                <WordmarkOutline />
              </svg>
            </a>
            {props.profile ? (
              <div id="profile-controls" />
            ) : (
              <a href={env.app} class="cta">
                {env.signedIn ? "Go to Ditto" : "Join Ditto"}
              </a>
            )}
          </header>
        )}
        {props.children}
        {props.fullscreen && (
          <footer>
            <a href={env.app} class="cta">
              {env.signedIn ? "Go to Ditto" : "Join Ditto"}
            </a>
          </footer>
        )}
      </body>
    </html>
  )
}
