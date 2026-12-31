import { resolve } from "node:path"
import { readFileSync } from "node:fs"
import tailwindcss from "@tailwindcss/vite"
import solid from "@solidjs/vite-plugin"
import { defineConfig, type Plugin } from "vite"
import { solidTranslate } from "solid-translate/vite"
import i18nConfig from "../../solid-translate.config.json" with { type: "json" }

const repoRoot = resolve(import.meta.dirname, "../..")
const fontNames = [
  "DittoBrandLocal-Regular.woff2",
  "DittoBrandLocal-Medium.woff2",
  "DittoBrandLocal-Bold.woff2",
  "DittoBrandLocal-Wordmark.woff2",
  "Lexend-OFL.txt",
  "Nunito-OFL.txt",
]

/** Copy only the shared brand fonts, never the PWA public directory/service worker. */
function authBrandFonts(): Plugin {
  const read = (name: string) =>
    readFileSync(resolve(repoRoot, "public/assets/brand-kit/fonts", name))
  return {
    name: "auth-brand-fonts",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || "/", "http://localhost")
          .pathname
        const name = pathname.slice("/assets/brand-kit/fonts/".length)
        if (
          !pathname.startsWith("/assets/brand-kit/fonts/") ||
          !fontNames.includes(name)
        )
          return next()
        response.setHeader(
          "Content-Type",
          name.endsWith(".woff2") ? "font/woff2" : "text/plain; charset=utf-8"
        )
        response.end(read(name))
      })
    },
    generateBundle() {
      for (const name of fontNames)
        this.emitFile({
          type: "asset",
          fileName: "assets/brand-kit/fonts/" + name,
          source: read(name),
        })
    },
  }
}

export default defineConfig({
  root: import.meta.dirname,
  envDir: repoRoot,
  publicDir: resolve(import.meta.dirname, "public"),
  plugins: [
    authBrandFonts(),
    solid({
      ssr: true,
      start: {
        middleware: "src/middleware.ts",
        renderMode: "async",
        node: true,
      },
    }),
    tailwindcss(),
    solidTranslate({
      sourceLocale: i18nConfig.sourceLocale,
      targetLocales: i18nConfig.targetLocales,
      localesDir: resolve(repoRoot, "src/locales"),
      include: [
        resolve(repoRoot, "src/**/*.tsx"),
        resolve(repoRoot, "src/**/*.ts"),
        resolve(import.meta.dirname, "src/**/*.tsx"),
        resolve(import.meta.dirname, "src/**/*.ts"),
      ],
      translate: false,
    }),
  ],
  resolve: {
    alias: { "@": resolve(repoRoot, "src") },
    dedupe: ["solid-js", "@solidjs/web"],
  },
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
  preview: { host: "127.0.0.1", port: 5180, strictPort: true },
  build: { target: "esnext", sourcemap: true },
  ssr: { noExternal: true },
})
