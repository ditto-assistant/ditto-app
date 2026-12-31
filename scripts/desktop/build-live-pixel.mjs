// Bundles the app's 3D Pixel for the floating Live window, a plain page that
// may only load its own files.
import { build } from "esbuild"
import { resolve } from "node:path"

export const LIVE_PIXEL = "desktop/runtime/src/live/client/pixel-3d.js"

/** electron.vite.config.ts calls this for both `dev` and `build`. */
export async function buildLivePixel(root) {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/desktop/livePixel.ts"],
    outfile: LIVE_PIXEL,
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "chrome140",
    legalComments: "eof",
    alias: { "@": resolve(root, "src") },
  })
}
