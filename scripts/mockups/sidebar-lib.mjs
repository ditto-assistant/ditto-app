import { chromium } from "playwright"
import { preview } from "vite"

/** Serves an existing simulator build offline and opens it at phone size. */
export async function serve(outDir = "build") {
  const server = await preview({
    configFile: false,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0 },
  })
  return {
    origin: "http://127.0.0.1:" + server.httpServer.address().port,
    close: () => server.close(),
  }
}

export async function phone(
  origin,
  { headless = true, args = [], ...context } = {}
) {
  const browser = await chromium.launch({ headless, args })
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 860 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    colorScheme: "dark",
    serviceWorkers: "block",
    ...context,
  })
  const page = await ctx.newPage()
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  )
  await page.routeWebSocket(/.*/, (socket) => socket.close())
  return { browser, page }
}
