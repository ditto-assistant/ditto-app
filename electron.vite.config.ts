import { cpSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig, externalizeDepsPlugin } from "electron-vite"
import { buildLivePixel } from "./scripts/desktop/build-live-pixel.mjs"

const configDir = dirname(fileURLToPath(import.meta.url))
const desktopURL = process.env.DITTO_DESKTOP_URL ?? ""
const desktopReleaseChannel =
  process.env.DITTO_DESKTOP_RELEASE_CHANNEL ??
  process.env.DITTO_DESKTOP_CHANNEL ??
  ""

export default defineConfig({
  main: {
    define: {
      __DITTO_DESKTOP_RELEASE_CHANNEL__: JSON.stringify(desktopReleaseChannel),
      __DITTO_DESKTOP_SIGNED_RELEASE__: JSON.stringify(
        process.env.DITTO_DESKTOP_REQUIRE_SIGNING === "true"
      ),
      __DITTO_DESKTOP_URL__: JSON.stringify(desktopURL),
      // Set only for a signed build whose entitlements carry this group.
      __DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP__: JSON.stringify(
        process.env.DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP ?? ""
      ),
    },
    plugins: [
      externalizeDepsPlugin(),
      {
        name: "live-pixel",
        buildStart: () => buildLivePixel(configDir),
      },
      {
        name: "desktop-panels",
        writeBundle({ dir }) {
          if (!dir) throw new Error("Missing Electron main output directory")
          cpSync(
            resolve(configDir, "desktop/panel/permissions"),
            resolve(dir, "permissions"),
            { recursive: true }
          )
          cpSync(
            resolve(configDir, "desktop/panel/boxes"),
            resolve(dir, "boxes"),
            { recursive: true }
          )
          cpSync(
            resolve(configDir, "desktop/panel/launcher"),
            resolve(dir, "launcher"),
            { recursive: true }
          )
        },
      },
    ],
    build: {
      outDir: "dist-electron/main",
      lib: {
        entry: resolve(configDir, "desktop/main.ts"),
        formats: ["es"],
      },
      rollupOptions: {
        external: ["electron"],
        output: {
          entryFileNames: "main.js",
        },
      },
    },
  },
  preload: {
    define: {
      __DITTO_DESKTOP_RELEASE_CHANNEL__: JSON.stringify(desktopReleaseChannel),
    },
    plugins: [
      externalizeDepsPlugin({ exclude: ["electron-chrome-extensions"] }),
      {
        name: "self-contained-preloads",
        generateBundle(_options, bundle) {
          // A sandboxed preload cannot require a file, so one shared chunk
          // leaves the whole window without its bridge.
          for (const file of Object.values(bundle))
            if (file.type === "chunk" && !file.isEntry)
              this.error(`Preloads share ${file.fileName}: ${file.moduleIds}`)
        },
      },
    ],
    build: {
      outDir: "dist-electron/preload",
      rollupOptions: {
        input: {
          preload: resolve(configDir, "desktop/preload.ts"),
          "browser-chrome-preload": resolve(
            configDir,
            "desktop/browserChromePreload.ts"
          ),
          launcher: resolve(configDir, "desktop/launcher/preload.ts"),
        },
        external: ["electron"],
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
})
