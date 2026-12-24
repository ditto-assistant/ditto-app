import type { installSimulatorHooks as installSimulatorHooksImpl } from "@/simulator/installSimulator"

/**
 * Non-simulator builds resolve `@/simulator/installSimulator` here (see the
 * alias in vite.config.ts), so the simulator's mock API is never bundled.
 */
export const installSimulatorHooks: typeof installSimulatorHooksImpl = () => {}
