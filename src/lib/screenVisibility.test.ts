import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createScreenVisibilityMonitor,
  type DittoScreenVisibilityPlugin,
  type NativeScreenVisibilityState,
  SCREEN_VISIBILITY_HEARTBEAT_MS,
  type ScreenVisibilityReport,
} from "./screenVisibility"

class FakeEventTarget {
  private listeners = new Map<string, Set<EventListener>>()
  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }
  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }
  dispatch(type: string): void {
    const event = { type } as Event
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event)
    }
  }
}

class FakeDocument extends FakeEventTarget {
  visibilityState: DocumentVisibilityState = "visible"
}

describe("createScreenVisibilityMonitor", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("web path: reports visible=true when visible, false on hidden/pagehide/freeze, null when unknown, and heartbeats", () => {
    const doc = new FakeDocument()
    const win = new FakeEventTarget()
    const reports: ScreenVisibilityReport[] = []
    let now = 1_000_000

    const monitor = createScreenVisibilityMonitor(
      (report) => reports.push(report),
      {
        platform: () => "web",
        isNativeIOS: () => false,
        isNativeAndroid: () => false,
        doc: doc as unknown as Document,
        win: win as unknown as Window,
        now: () => now,
      }
    )

    monitor.start()
    expect(reports.at(-1)).toEqual({
      visible: true,
      platform: "web",
      source: "document_visibility",
      clientTimestampMs: 1_000_000,
    })

    // Screen off / tab hidden
    now += 1000
    doc.visibilityState = "hidden"
    doc.dispatch("visibilitychange")
    expect(reports.at(-1)?.visible).toBe(false)

    // Screen back on
    now += 1000
    doc.visibilityState = "visible"
    doc.dispatch("visibilitychange")
    expect(reports.at(-1)?.visible).toBe(true)

    // pagehide -> false, pageshow -> true
    win.dispatch("pagehide")
    expect(reports.at(-1)?.visible).toBe(false)
    win.dispatch("pageshow")
    expect(reports.at(-1)?.visible).toBe(true)

    // freeze -> false, resume -> true
    doc.dispatch("freeze")
    expect(reports.at(-1)?.visible).toBe(false)
    doc.dispatch("resume")
    expect(reports.at(-1)?.visible).toBe(true)

    // Unknown visibilityState fails closed (null)
    ;(doc as { visibilityState: unknown }).visibilityState = "prerender"
    doc.dispatch("visibilitychange")
    expect(reports.at(-1)?.visible).toBeNull()

    // Heartbeat fires on interval
    doc.visibilityState = "visible"
    const countBefore = reports.length
    vi.advanceTimersByTime(SCREEN_VISIBILITY_HEARTBEAT_MS)
    expect(reports.length).toBe(countBefore + 1)
    expect(reports.at(-1)?.visible).toBe(true)

    // Stop cancels timers and listeners
    monitor.stop()
    const countAfterStop = reports.length
    vi.advanceTimersByTime(SCREEN_VISIBILITY_HEARTBEAT_MS * 2)
    doc.visibilityState = "hidden"
    doc.dispatch("visibilitychange")
    expect(reports.length).toBe(countAfterStop)
  })

  it("desktop path: uses Electron screenVisibility bridge and fails closed if bridge is missing", async () => {
    const reports: ScreenVisibilityReport[] = []
    const holder: {
      onChange?: (snap: {
        visible: boolean
        source: "electron_power_monitor"
        locked: boolean
        suspended: boolean
        observedAtMs: number
      }) => void
    } = {}
    const unsubscribe = vi.fn()

    const monitor = createScreenVisibilityMonitor((r) => reports.push(r), {
      platform: () => "desktop",
      isNativeIOS: () => false,
      isNativeAndroid: () => false,
      desktopBridge: () => ({
        status: async () => ({
          ok: true,
          value: {
            visible: true,
            source: "electron_power_monitor",
            locked: false,
            suspended: false,
            observedAtMs: 100,
          },
        }),
        onChange: (cb) => {
          holder.onChange = cb
          return unsubscribe
        },
      }),
    })

    monitor.start()
    await Promise.resolve()
    expect(reports.at(-1)?.visible).toBe(true)
    expect(reports.at(-1)?.platform).toBe("desktop")
    expect(reports.at(-1)?.source).toBe("electron_power_monitor")

    holder.onChange?.({
      visible: false,
      source: "electron_power_monitor",
      locked: true,
      suspended: false,
      observedAtMs: 200,
    })
    expect(reports.at(-1)?.visible).toBe(false)

    monitor.stop()
    expect(unsubscribe).toHaveBeenCalledOnce()

    // Missing bridge fails closed as null
    const missingReports: ScreenVisibilityReport[] = []
    const missingMonitor = createScreenVisibilityMonitor(
      (r) => missingReports.push(r),
      {
        platform: () => "desktop",
        isNativeIOS: () => false,
        isNativeAndroid: () => false,
        desktopBridge: () => undefined,
      }
    )
    missingMonitor.start()
    expect(missingReports.at(-1)?.visible).toBeNull()
    expect(missingReports.at(-1)?.source).toBe("electron_bridge_unavailable")
    missingMonitor.stop()
  })

  it("iOS path: combines native DittoScreenVisibility plugin with document.visibilityState and fails closed on plugin error", async () => {
    const doc = new FakeDocument()
    const win = new FakeEventTarget()
    const reports: ScreenVisibilityReport[] = []
    const holder: {
      listener?: (e: NativeScreenVisibilityState) => void
    } = {}
    const removeListener = vi.fn(async () => {})

    const plugin: DittoScreenVisibilityPlugin = {
      getState: vi.fn(async () => ({
        visible: true,
        source: "ios_application_state",
        observedAtMs: 100,
      })),
      addListener: vi.fn(async (_event, cb) => {
        holder.listener = cb
        return { remove: removeListener }
      }),
    }

    const monitor = createScreenVisibilityMonitor((r) => reports.push(r), {
      platform: () => "ios",
      isNativeIOS: () => true,
      isNativeAndroid: () => false,
      nativePlugin: plugin,
      doc: doc as unknown as Document,
      win: win as unknown as Window,
    })

    monitor.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(reports.at(-1)?.visible).toBe(true)
    expect(reports.at(-1)?.platform).toBe("ios")
    expect(reports.at(-1)?.source).toBe("ios_native_and_document")

    // Native reports screen locked/off while WebView still thinks visible -> false
    holder.listener?.({ visible: false, source: "ios_application_state" })
    expect(reports.at(-1)?.visible).toBe(false)

    // Native reports active again -> true
    holder.listener?.({
      visible: true,
      source: "ios_application_state",
      observedAtMs: 200,
    })
    expect(reports.at(-1)?.visible).toBe(true)

    // Delayed stale getState() snapshot must NOT overwrite a newer screen-off event
    holder.listener?.({
      visible: false,
      source: "ios_application_state",
      observedAtMs: 300,
    })
    expect(reports.at(-1)?.visible).toBe(false)
    vi.mocked(plugin.getState).mockResolvedValueOnce({
      visible: true,
      source: "ios_application_state",
      observedAtMs: 250,
    })
    vi.advanceTimersByTime(SCREEN_VISIBILITY_HEARTBEAT_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(reports.at(-1)?.visible).toBe(false)

    // Restore visible for document hidden check
    holder.listener?.({
      visible: true,
      source: "ios_application_state",
      observedAtMs: 400,
    })
    expect(reports.at(-1)?.visible).toBe(true)

    // Advancing one heartbeat interval with unchanged native poll result emits
    // only the single heartbeat report (no duplicate emission from poll).
    const beforeHeartbeat = reports.length
    vi.mocked(plugin.getState).mockResolvedValueOnce({
      visible: true,
      source: "ios_application_state",
      observedAtMs: 500,
    })
    vi.advanceTimersByTime(SCREEN_VISIBILITY_HEARTBEAT_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(reports.length - beforeHeartbeat).toBe(1)
    expect(reports.at(-1)?.visible).toBe(true)

    // WebView hidden -> false
    doc.visibilityState = "hidden"
    doc.dispatch("visibilitychange")
    expect(reports.at(-1)?.visible).toBe(false)

    monitor.stop()
    expect(removeListener).toHaveBeenCalledOnce()

    // Failing native plugin fails closed as null
    const failReports: ScreenVisibilityReport[] = []
    const failingPlugin: DittoScreenVisibilityPlugin = {
      getState: vi.fn(async () => {
        throw new Error("plugin missing")
      }),
      addListener: vi.fn(async () => {
        throw new Error("plugin missing")
      }),
    }
    const failMonitor = createScreenVisibilityMonitor(
      (r) => failReports.push(r),
      {
        platform: () => "ios",
        isNativeIOS: () => true,
        isNativeAndroid: () => false,
        nativePlugin: failingPlugin,
        doc: new FakeDocument() as unknown as Document,
        win: new FakeEventTarget() as unknown as Window,
      }
    )
    failMonitor.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(failReports.at(-1)?.visible).toBeNull()
    failMonitor.stop()
  })

  it("Android path: combines native DittoScreenVisibility plugin with document.visibilityState and fails closed on plugin error", async () => {
    const doc = new FakeDocument()
    const win = new FakeEventTarget()
    const reports: ScreenVisibilityReport[] = []
    const holder: {
      listener?: (e: NativeScreenVisibilityState) => void
    } = {}
    const removeListener = vi.fn(async () => {})

    const plugin: DittoScreenVisibilityPlugin = {
      getState: vi.fn(async () => ({
        visible: true,
        source: "android_power_manager",
        observedAtMs: 100,
      })),
      addListener: vi.fn(async (_event, cb) => {
        holder.listener = cb
        return { remove: removeListener }
      }),
    }

    const monitor = createScreenVisibilityMonitor((r) => reports.push(r), {
      platform: () => "android",
      isNativeIOS: () => false,
      isNativeAndroid: () => true,
      nativePlugin: plugin,
      doc: doc as unknown as Document,
      win: win as unknown as Window,
    })

    monitor.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(reports.at(-1)?.visible).toBe(true)
    expect(reports.at(-1)?.platform).toBe("android")
    expect(reports.at(-1)?.source).toBe("android_native_and_document")

    // ACTION_SCREEN_OFF / keyguard locked -> false even though WebView timers remain resumed
    holder.listener?.({ visible: false, source: "android_power_manager" })
    expect(reports.at(-1)?.visible).toBe(false)

    // Unlocked and resumed -> true
    holder.listener?.({ visible: true, source: "android_power_manager" })
    expect(reports.at(-1)?.visible).toBe(true)

    monitor.stop()
    expect(removeListener).toHaveBeenCalledOnce()

    // Missing/throwing Android plugin fails closed as null
    const failReports: ScreenVisibilityReport[] = []
    const failingPlugin: DittoScreenVisibilityPlugin = {
      getState: vi.fn(async () => {
        throw new Error("not implemented")
      }),
      addListener: vi.fn(async () => {
        throw new Error("not implemented")
      }),
    }
    const failMonitor = createScreenVisibilityMonitor(
      (r) => failReports.push(r),
      {
        platform: () => "android",
        isNativeIOS: () => false,
        isNativeAndroid: () => true,
        nativePlugin: failingPlugin,
        doc: new FakeDocument() as unknown as Document,
        win: new FakeEventTarget() as unknown as Window,
      }
    )
    failMonitor.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(failReports.at(-1)?.visible).toBeNull()
    failMonitor.stop()
  })
})
