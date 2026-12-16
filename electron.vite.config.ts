import { cpSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig, externalizeDepsPlugin } from "electron-vite"

const configDir = dirname(fileURLToPath(import.meta.url))
const desktopURL = process.env.DITTO_DESKTOP_URL ?? ""
const desktopReleaseChannel =
  process.env.DITTO_DESKTOP_RELEASE_CHANNEL ??
  process.env.DITTO_DESKTOP_CHANNEL ??
  ""

export default defineConfig({
  main: {
    define: {
      __DITTO_MESSAGES_CONNECTOR_QA__: JSON.stringify(
        process.env.DITTO_MESSAGES_CONNECTOR_QA === "true" &&
          process.env.DITTO_DESKTOP_REQUIRE_SIGNING !== "true"
      ),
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
        name: "computer-permission-panel",
        writeBundle({ dir }) {
          if (!dir) throw new Error("Missing Electron main output directory")
          cpSync(
            resolve(configDir, "desktop/panel/permissions"),
            resolve(dir, "permissions"),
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
      __DITTO_MESSAGES_CONNECTOR_QA__: JSON.stringify(
        process.env.DITTO_MESSAGES_CONNECTOR_QA === "true" &&
          process.env.DITTO_DESKTOP_REQUIRE_SIGNING !== "true"
      ),
      __DITTO_DESKTOP_RELEASE_CHANNEL__: JSON.stringify(desktopReleaseChannel),
    },
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: "dist-electron/preload",
      lib: {
        entry: resolve(configDir, "desktop/preload.ts"),
        formats: ["cjs"],
      },
      rollupOptions: {
        external: ["electron"],
        output: {
          entryFileNames: "preload.cjs",
        },
      },
    },
  },
})
