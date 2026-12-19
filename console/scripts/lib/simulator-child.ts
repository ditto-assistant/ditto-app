/** Child-owned listeners report readiness over IPC, never by probing an unknown HTTP server. */
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";

let configure!: (urls: Record<string, string>) => void;
const configured = new Promise<Record<string, string>>((resolve) => {
  configure = resolve;
});
process.on("message", (message: any) => {
  if (message?.type === "configure") configure(message.urls);
});

const options = JSON.parse(process.env.CONSOLE_SIM_CHILD!) as {
  app: "mock" | "admin" | "platform";
  port: number;
  host: string;
  strictPort: boolean;
};
let close: (() => Promise<void>) | undefined;
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await close?.();
  process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
process.on("disconnect", () => void stop());

try {
  let port: number;
  if (options.app === "mock") {
    const { createConsoleSimulator } = await import("../../tools/mock-api/server");
    const { serveSimulator } = await import("@omniaura/scenario-sim/server");
    const running = await serveSimulator(createConsoleSimulator(), options);
    close = running.close;
    port = running.port;
  } else {
    const { createServer } = await import("vite");
    const cacheRoot = resolve("node_modules/.vite");
    await mkdir(cacheRoot, { recursive: true });
    const cacheDir = await mkdtemp(join(cacheRoot, "simulator-"));
    const running = await createServer({
      mode: "simulator",
      // Concurrent launches must not rewrite each other's optimizer metadata.
      cacheDir,
      plugins: [
        {
          name: "console-simulator-session",
          transformIndexHtml: {
            order: "pre",
            async handler() {
              const urls = await configured;
              return [
                {
                  tag: "script",
                  children:
                    "window.__CONSOLE_SIMULATOR_URLS__=" +
                    JSON.stringify(urls).replace(/</g, "\\u003c"),
                  injectTo: "head-prepend",
                },
              ];
            },
          },
        },
      ],
      server: {
        host: options.host,
        port: options.port,
        strictPort: options.strictPort,
        open: false,
      },
    });
    close = async () => {
      await running.close();
      await rm(cacheDir, { recursive: true, force: true });
    };
    await running.listen();
    const address = running.httpServer!.address();
    if (!address || typeof address === "string") throw new Error("Vite did not bind TCP");
    port = address.port;
  }
  if (stopping) await close();
  else process.send?.({ type: "ready", port });
} catch (error) {
  console.error(error);
  await close?.();
  process.exit(1);
}
