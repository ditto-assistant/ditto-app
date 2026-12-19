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
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        {image && <meta name="twitter:image" content={image} />}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossorigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Lora:wght@500;600;700&display=swap"
        />
        <link rel="stylesheet" href={env.css} />
      </head>
      <body class={props.fullscreen ? "artifact-page" : undefined}>
        {props.children}
        <footer class="border-t border-border bg-card px-4 py-8 text-center">
          <p class="mb-3 text-sm text-muted-foreground">
            Made with{" "}
            <a
              href={env.app}
              class="font-medium text-link no-underline hover:text-primary"
            >
              Ditto
            </a>
          </p>
          <a href={env.app} class="cta">
            {env.signedIn ? "Go to Ditto" : "Join Ditto"}
          </a>
        </footer>
      </body>
    </html>
  )
}
