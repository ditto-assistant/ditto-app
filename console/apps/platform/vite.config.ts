import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import solidPulse from "@omniaura/solid-pulse/vite";
import { consoleSolidGrab } from "../../tools/solid-grab";

export default defineConfig(({ mode }) => ({
  plugins: [
    tanstackRouter({ target: "solid", autoCodeSplitting: true }),
    // The simulator (bun run simulator) is a plain client dev server against
    // tools/mock-api; the Worker (and its CSP) only matters for real deploys.
    ...(mode === "simulator" ? [] : [cloudflare()]),
    tailwindcss(),
    consoleSolidGrab(),
    solidPulse({ autoImport: false }),
    solid({ dev: mode === "simulator" ? true : undefined }),
  ],
  // Simulator builds keep component names, so solid-pulse and
  // `bun run test:navigation` report `EndpointTools`, not `Ge`. Production
  // output is unaffected.
  build: mode === "simulator" ? { minify: false } : undefined,
}));
