import type { Plugin } from "vite"

const CHEVROTAIN_DIAGRAMS_ESM_RE =
  /[/\\]node_modules[/\\]chevrotain[/\\]lib_esm[/\\]src[/\\]diagrams[/\\]render_public\.js$/
const CHEVROTAIN_DIAGRAMS_CJS_RE =
  /[/\\]node_modules[/\\]chevrotain[/\\]lib[/\\]src[/\\]diagrams[/\\]render_public\.js$/

/**
 * Strips unused remote-script HTML generator code from third-party modules
 * in the Chrome extension build so the packaged ZIP contains zero remote
 * `<script src="https://...">` URLs (Chrome Web Store Manifest V3 Blue Argon
 * policy).
 *
 * `fast-formula-parser` depends on `chevrotain`, whose `api.js` eagerly
 * imports `diagrams/render_public.js` even though formula evaluation never
 * calls `createSyntaxDiagramsCode`. That file embeds unpkg.com `<script>`
 * URLs for syntax-diagram HTML generation.
 */
export function chromeExtensionStripRemoteCodePlugin(): Plugin {
  return {
    name: "ditto:chrome-extension-strip-remote-code",
    apply: "build",
    load(id) {
      const cleanId = id.split("?")[0]
      if (CHEVROTAIN_DIAGRAMS_ESM_RE.test(cleanId)) {
        return [
          "export function createSyntaxDiagramsCode() {",
          '  throw new Error("Syntax diagrams are not available in the Chrome extension.");',
          "}",
        ].join("\n")
      }
      if (CHEVROTAIN_DIAGRAMS_CJS_RE.test(cleanId)) {
        return [
          '"use strict";',
          'Object.defineProperty(exports, "__esModule", { value: true });',
          "exports.createSyntaxDiagramsCode = function createSyntaxDiagramsCode() {",
          '  throw new Error("Syntax diagrams are not available in the Chrome extension.");',
          "};",
        ].join("\n")
      }
      return null
    },
  }
}
