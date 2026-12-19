import { join } from "node:path";
import { root, type AppName } from "./sim";

export type RunningService = {
  app: AppName | "mock";
  port: number;
  proc: ReturnType<typeof Bun.spawn>;
};

export function launchService(
  options: {
    app: AppName | "mock";
    port: number;
    host: string;
    strictPort: boolean;
    scenario: string;
    apiBase?: string;
  },
  children: RunningService[],
): Promise<RunningService> {
  return new Promise((resolve, reject) => {
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const proc = Bun.spawn([process.execPath, join(root, "scripts/lib/simulator-child.ts")], {
      cwd: options.app === "mock" ? root : join(root, "apps", options.app),
      env: {
        ...process.env,
        CONSOLE_SIM_CHILD: JSON.stringify(options),
        MOCK_SCENARIO: options.scenario,
        VITE_SIMULATOR: "true",
        VITE_SIMULATOR_SCENARIO: options.scenario,
        VITE_SIMULATOR_API_BASE: options.apiBase,
      },
      stdout: "inherit",
      stderr: "inherit",
      ipc(message) {
        if (ready || message?.type !== "ready" || !Number.isInteger(message.port)) return;
        ready = true;
        clearTimeout(timer);
        service.port = message.port;
        resolve(service);
      },
    });
    const service: RunningService = { app: options.app, port: options.port, proc };
    children.push(service);
    timer = setTimeout(() => {
      proc.kill();
      reject(new Error(options.app + " startup timed out"));
    }, 60_000);
    void proc.exited.then((code) => {
      clearTimeout(timer);
      if (!ready) reject(new Error(options.app + " exited before readiness (" + code + ")"));
    });
  });
}

export async function stopServices(children: RunningService[]) {
  for (const { proc } of children) if (proc.exitCode === null) proc.kill("SIGTERM");
  await Promise.all(
    children.map(async ({ proc }) => {
      const timer = setTimeout(() => {
        if (proc.exitCode === null) proc.kill("SIGKILL");
      }, 3000);
      await proc.exited;
      clearTimeout(timer);
    }),
  );
}
