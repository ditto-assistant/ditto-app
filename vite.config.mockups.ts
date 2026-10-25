import { fileURLToPath } from "node:url"
import { resolve } from "node:path"
import { type Connect, defineConfig, type Plugin } from "vite"
import appConfig from "./vite.config"

const root = fileURLToPath(new URL(".", import.meta.url))
const requestedPort = Number(process.env.MOCKUPS_PORT || 3013)
const port =
  Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort <= 65535
    ? requestedPort
    : 3013

// /mockups, /mockups/<set>, /mockups/<set>/<version> all load the picker so a
// reload stays on the version being judged.
const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
  const url = req.url ?? "/"
  const path = url.split("?")[0]
  if (path === "/" || /^\/mockups(?:\/[^/]+)*\/?$/.test(path)) {
    req.url = "/mockups.html" + url.slice(path.length)
  }
  next()
}

const mockupRoutes: Plugin = {
  name: "ditto-mockup-routes",
  configureServer(server) {
    server.middlewares.use(rewrite)
  },
  configurePreviewServer(server) {
    server.middlewares.use(rewrite)
  },
}

export default defineConfig(async (env) => {
  const config = await (typeof appConfig === "function"
    ? appConfig(env)
    : appConfig)
  const plugins = (config.plugins ?? []).flat(3) as Plugin[]
  return {
    ...config,
    cacheDir: "node_modules/.vite-mockups",
    appType: "mpa",
    plugins: [
      mockupRoutes,
      ...plugins.filter(
        (plugin) =>
          plugin &&
          plugin.name !== "solid-pulse" &&
          plugin.name !== "solid-grab" &&
          // The app's service worker falls back to /index.html, which this
          // build does not emit.
          !plugin.name.startsWith("vite-plugin-pwa")
      ),
    ],
    server: { ...config.server, host: "127.0.0.1", port, strictPort: true },
    preview: { host: "127.0.0.1", port, strictPort: true },
    build: {
      ...config.build,
      outDir: "build/mockups",
      rolldownOptions: {
        input: { mockups: resolve(root, "mockups.html") },
      },
    },
  }
})
