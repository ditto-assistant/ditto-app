import { fileURLToPath } from "node:url"
import { existsSync, readFileSync } from "node:fs"
import { extname, resolve } from "node:path"
import { defineConfig, type Plugin } from "vite"
import appConfig from "./vite.config"
import { catalogDataRoute } from "./src/catalog/catalogRoutes"

const catalogRoot = fileURLToPath(new URL(".", import.meta.url))

const catalogFiles: Plugin = {
  name: "ditto-catalog-files",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const match = catalogDataRoute(req.url)
      if (!match) return next()
      res.setHeader("Content-Type", "application/json")
      res.end(readFileSync(resolve(catalogRoot, `src/catalog/${match}.json`)))
    })
  },
  generateBundle() {
    for (const name of ["screens", "elements", "assets"]) {
      this.emitFile({
        type: "asset",
        fileName: `catalog-data/${name}.json`,
        source: readFileSync(resolve(catalogRoot, `src/catalog/${name}.json`)),
      })
    }
    const assets = JSON.parse(
      readFileSync(resolve(catalogRoot, "src/catalog/assets.json"), "utf8")
    ) as { id: string; source: string; url: string; type: string }[]
    for (const asset of assets) {
      if (asset.type === "icon" || asset.url.startsWith("data:")) continue
      const path = resolve(catalogRoot, asset.source)
      if (!existsSync(path)) continue
      this.emitFile({
        type: "asset",
        fileName: `catalog-media/${asset.id}${extname(path)}`,
        source: readFileSync(path),
      })
    }
  },
}

export default defineConfig(async (env) => {
  const config = await (typeof appConfig === "function"
    ? appConfig(env)
    : appConfig)
  const plugins = (config.plugins ?? []).flat(3) as Plugin[]
  return {
    ...config,
    cacheDir: "node_modules/.vite-catalog",
    plugins: [
      ...plugins
        .filter((plugin) => plugin && plugin.name !== "solid-pulse")
        .map((plugin) =>
          plugin.name === "solid-grab"
            ? { ...plugin, apply: undefined, transformIndexHtml: undefined }
            : plugin
        ),
      catalogFiles,
    ],
    server: {
      ...config.server,
      host: "127.0.0.1",
      port: 3012,
      strictPort: true,
    },
    preview: { host: "127.0.0.1", port: 3012, strictPort: true },
    build: {
      ...config.build,
      outDir: "build/catalog",
      rolldownOptions: {
        input: {
          main: resolve(catalogRoot, "index.html"),
          catalog: resolve(catalogRoot, "catalog.html"),
          element: resolve(catalogRoot, "catalog-frame.html"),
          screen: resolve(catalogRoot, "catalog-app.html"),
        },
      },
    },
  }
})
