import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  initUpdateService: vi.fn(),
  isDesktopApp: vi.fn(() => false),
}))

vi.mock("@/lib/platform", () => ({
  isDesktopApp: mocks.isDesktopApp,
}))

vi.mock("@/lib/updateService", () => ({
  initUpdateService: mocks.initUpdateService,
}))

function installServiceWorkerMock(registrations: { unregister: () => void }[]) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistrations: vi.fn().mockResolvedValue(registrations),
    },
  })
}

describe("update service bootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isDesktopApp.mockReturnValue(false)
    Reflect.deleteProperty(window, "requestIdleCallback")
    Reflect.deleteProperty(navigator, "serviceWorker")
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("does not initialize the PWA update service in the desktop shell", async () => {
    const { bootstrapUpdateService, shouldBootstrapUpdateService } =
      await import("./updateBootstrap")
    mocks.isDesktopApp.mockReturnValue(true)

    expect(shouldBootstrapUpdateService()).toBe(false)
    bootstrapUpdateService({ isDev: false })

    vi.advanceTimersByTime(1_000)
    expect(mocks.initUpdateService).not.toHaveBeenCalled()
  })

  it("initializes the PWA update service for web builds when idle", async () => {
    const { bootstrapUpdateService, shouldBootstrapUpdateService } =
      await import("./updateBootstrap")

    expect(shouldBootstrapUpdateService()).toBe(true)
    bootstrapUpdateService({ isDev: false })

    expect(mocks.initUpdateService).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(mocks.initUpdateService).toHaveBeenCalledTimes(1)
  })

  it("uses requestIdleCallback when available", async () => {
    const { bootstrapUpdateService } = await import("./updateBootstrap")
    const requestIdleCallback = vi.fn((callback: IdleRequestCallback) => {
      callback({
        didTimeout: false,
        timeRemaining: () => 10,
      })
      return 1
    })
    Object.defineProperty(window, "requestIdleCallback", {
      configurable: true,
      value: requestIdleCallback,
    })

    bootstrapUpdateService({ isDev: false })

    expect(requestIdleCallback).toHaveBeenCalledTimes(1)
    expect(mocks.initUpdateService).toHaveBeenCalledTimes(1)
  })

  it("unregisters existing service workers in development web builds", async () => {
    const { bootstrapUpdateService } = await import("./updateBootstrap")
    const registration = { unregister: vi.fn() }
    installServiceWorkerMock([registration])

    bootstrapUpdateService({ isDev: true })
    await Promise.resolve()

    expect(registration.unregister).toHaveBeenCalledTimes(1)
    expect(mocks.initUpdateService).not.toHaveBeenCalled()
  })

  it("does not touch service workers in desktop development builds", async () => {
    const { bootstrapUpdateService } = await import("./updateBootstrap")
    const registration = { unregister: vi.fn() }
    installServiceWorkerMock([registration])
    mocks.isDesktopApp.mockReturnValue(true)

    bootstrapUpdateService({ isDev: true })
    await Promise.resolve()

    expect(registration.unregister).not.toHaveBeenCalled()
    expect(mocks.initUpdateService).not.toHaveBeenCalled()
  })
})
