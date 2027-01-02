/**
 * Formal TLA-ts spec for `src/lib/liveAudioSession.ts`.
 *
 * Models the concurrent async lifecycle of `createLiveAudioSession()` on native
 * iOS/Android: overlapping `start()`, `update()`, and `stop()` calls racing
 * across `removeNativeListeners()`, `addListener("action")`,
 * `addListener("interruption")`, `DittoLiveAudioSession.start()`,
 * `DittoLiveAudioSession.stop()`, web keepalive audio, MediaSession fallback,
 * and Web Lock acquisition.
 */

// Production controller state
let active = false
let generation = 0
let nativeStarted = false
let nativeFailed = false
let nativeHasActiveService = false
let pendingNativeStop = false
let stateUpdatedDuringStart = false
let currentStateVer = 0
let nativeListenerOwner = 0 // 0 = none, 1 = fiber1, 2 = fiber2
let installedListenerCount = 0
let webKeepalivePlaying = false
let webMediaSessionActive = false
let webLockHeld = false
let lockPendingGen = 0

// Simulated OS / native plugin state
let osNativeRunning = false
let osNativeStateVer = 0
let osListenerCount = 0

// Start fiber 1 (phase: 0=idle, 1=removingListeners, 2=addAction, 3=addInterruption, 4=pluginStart)
let s1Phase = 0
let s1Gen = 0
let s1Ver = 0
let s1LocalHandles = 0

// Start fiber 2
let s2Phase = 0
let s2Gen = 0
let s2Ver = 0
let s2LocalHandles = 0

// Stop fiber 1 (phase: 0=idle, 1=removingListeners before plugin.stop)
let t1Phase = 0
let t1Gen = 0
let t1ShouldStop = false

// Stop fiber 2
let t2Phase = 0
let t2Gen = 0
let t2ShouldStop = false

const MAX_GEN = 3
const MAX_VER = 2

function removeInstalledListeners(): void {
  if (installedListenerCount > 0) {
    osListenerCount -= installedListenerCount
    installedListenerCount = 0
  }
  if (nativeListenerOwner === 1) {
    s1LocalHandles = 0
    nativeListenerOwner = 0
  } else if (nativeListenerOwner === 2) {
    s2LocalHandles = 0
    nativeListenerOwner = 0
  }
}

export function startSession(): void {
  if (generation >= MAX_GEN) return
  if (s1Phase !== 0 && s2Phase !== 0) return
  generation += 1
  if (currentStateVer < MAX_VER) currentStateVer += 1
  active = true
  if (nativeStarted) nativeHasActiveService = true
  if (nativeFailed) {
    // Clearing prior native-failure web fallback before retrying native start.
    webKeepalivePlaying = false
    webMediaSessionActive = false
  }
  nativeStarted = false
  nativeFailed = false
  pendingNativeStop = false
  stateUpdatedDuringStart = false
  if (!webLockHeld && lockPendingGen === 0) {
    lockPendingGen = generation
  }
  if (s1Phase === 0) {
    s1Phase = 1
    s1Gen = generation
    s1Ver = currentStateVer
    s1LocalHandles = 0
  } else {
    s2Phase = 1
    s2Gen = generation
    s2Ver = currentStateVer
    s2LocalHandles = 0
  }
}

export function updateSession(): void {
  if (!active || currentStateVer >= MAX_VER) return
  currentStateVer += 1
  if (nativeFailed) {
    webMediaSessionActive = true
  }
  if (nativeStarted) {
    osNativeStateVer = currentStateVer
  } else {
    stateUpdatedDuringStart = true
  }
}

export function stopSession(): void {
  if (generation >= MAX_GEN) return
  if (t1Phase !== 0 && t2Phase !== 0) return
  generation += 1
  active = false
  currentStateVer = 0
  webKeepalivePlaying = false
  webLockHeld = false
  webMediaSessionActive = false
  const shouldStop =
    nativeStarted || nativeFailed || nativeHasActiveService || pendingNativeStop
  nativeStarted = false
  nativeFailed = false
  pendingNativeStop = shouldStop
  stateUpdatedDuringStart = false
  removeInstalledListeners()
  if (t1Phase === 0) {
    t1Phase = 1
    t1Gen = generation
    t1ShouldStop = shouldStop
  } else {
    t2Phase = 1
    t2Gen = generation
    t2ShouldStop = shouldStop
  }
}

function advanceStartFiber(which: 1 | 2, succeed: boolean): void {
  const phase = which === 1 ? s1Phase : s2Phase
  const gen = which === 1 ? s1Gen : s2Gen
  const ver = which === 1 ? s1Ver : s2Ver
  if (phase === 0) return

  const setIdle = () => {
    if (which === 1) {
      s1Phase = 0
      s1Gen = 0
      s1Ver = 0
      s1LocalHandles = 0
    } else {
      s2Phase = 0
      s2Gen = 0
      s2Ver = 0
      s2LocalHandles = 0
    }
  }

  const cleanupLocalHandles = () => {
    if (nativeListenerOwner === which) {
      nativeListenerOwner = 0
      installedListenerCount = 0
    }
    const handles = which === 1 ? s1LocalHandles : s2LocalHandles
    if (handles > 0) {
      osListenerCount -= handles
      if (which === 1) s1LocalHandles = 0
      else s2LocalHandles = 0
    }
  }

  if (phase === 1) {
    if (!succeed) return
    removeInstalledListeners()
    if (!active || generation !== gen) {
      setIdle()
      return
    }
    if (which === 1) s1Phase = 2
    else s2Phase = 2
    return
  }

  if (phase === 2) {
    if (succeed) {
      osListenerCount += 1
      if (which === 1) s1LocalHandles = 1
      else s2LocalHandles = 1
      if (!active || generation !== gen) {
        cleanupLocalHandles()
        setIdle()
        return
      }
      if (which === 1) s1Phase = 3
      else s2Phase = 3
      return
    }
    cleanupLocalHandles()
    if (!active) {
      osNativeRunning = false
      setIdle()
      return
    }
    if (generation === gen) {
      if (nativeHasActiveService) {
        nativeHasActiveService = false
        osNativeRunning = false
      }
      nativeFailed = true
      webKeepalivePlaying = true
      webMediaSessionActive = true
    }
    setIdle()
    return
  }

  if (phase === 3) {
    if (succeed) {
      osListenerCount += 1
      if (which === 1) s1LocalHandles = 2
      else s2LocalHandles = 2
      if (!active || generation !== gen) {
        cleanupLocalHandles()
        setIdle()
        return
      }
      nativeListenerOwner = which
      installedListenerCount = 2
      if (which === 1) s1Phase = 4
      else s2Phase = 4
      return
    }
    cleanupLocalHandles()
    if (!active) {
      osNativeRunning = false
      setIdle()
      return
    }
    if (generation === gen) {
      if (nativeHasActiveService) {
        nativeHasActiveService = false
        osNativeRunning = false
      }
      nativeFailed = true
      webKeepalivePlaying = true
      webMediaSessionActive = true
    }
    setIdle()
    return
  }

  // phase === 4: DittoLiveAudioSession.start(initialState) settles
  if (succeed) {
    osNativeRunning = true
    osNativeStateVer = ver
    if (!active || generation !== gen) {
      if (!active || nativeFailed) {
        nativeHasActiveService = false
        pendingNativeStop = false
        osNativeRunning = false
      } else {
        nativeHasActiveService = true
        if (nativeStarted) {
          osNativeStateVer = currentStateVer
        } else {
          stateUpdatedDuringStart = true
        }
      }
      cleanupLocalHandles()
      setIdle()
      return
    }
    nativeStarted = true
    nativeHasActiveService = true
    if (stateUpdatedDuringStart) {
      stateUpdatedDuringStart = false
      osNativeStateVer = currentStateVer
    }
    setIdle()
    return
  }

  // DittoLiveAudioSession.start rejected
  cleanupLocalHandles()
  if (!active) {
    nativeHasActiveService = false
    pendingNativeStop = false
    osNativeRunning = false
    setIdle()
    return
  }
  if (generation === gen) {
    if (nativeHasActiveService) {
      nativeHasActiveService = false
      osNativeRunning = false
    }
    nativeFailed = true
    webKeepalivePlaying = true
    webMediaSessionActive = true
  }
  setIdle()
}

export function start1Resolve(): void {
  advanceStartFiber(1, true)
}

export function start1Reject(): void {
  advanceStartFiber(1, false)
}

export function start2Resolve(): void {
  advanceStartFiber(2, true)
}

export function start2Reject(): void {
  advanceStartFiber(2, false)
}

export function stop1Finish(): void {
  if (t1Phase === 0) return
  if (t1ShouldStop && generation === t1Gen) {
    nativeHasActiveService = false
    pendingNativeStop = false
    osNativeRunning = false
  }
  t1Phase = 0
  t1Gen = 0
  t1ShouldStop = false
}

export function stop2Finish(): void {
  if (t2Phase === 0) return
  if (t2ShouldStop && generation === t2Gen) {
    nativeHasActiveService = false
    pendingNativeStop = false
    osNativeRunning = false
  }
  t2Phase = 0
  t2Gen = 0
  t2ShouldStop = false
}

export function webLockGrant(): void {
  if (lockPendingGen === 0) return
  const expected = lockPendingGen
  lockPendingGen = 0
  if (active && generation === expected) {
    webLockHeld = true
  }
}

function allFibersIdle(): boolean {
  return s1Phase === 0 && s2Phase === 0 && t1Phase === 0 && t2Phase === 0
}

export function invNoContradictoryNativeFlags(): boolean {
  return !(nativeStarted && nativeFailed)
}

export function invNoOrphanedNativeServiceWhenIdle(): boolean {
  if (active || !allFibersIdle()) return true
  return !osNativeRunning
}

export function invNoDualNativeAndWebSession(): boolean {
  if (!active || !allFibersIdle()) return true
  return !(osNativeRunning && (webKeepalivePlaying || webMediaSessionActive))
}

export function invNoLeakedNativeListenersWhenIdle(): boolean {
  if (active || !allFibersIdle()) return true
  return osListenerCount === 0
}

export function invWebLockReleasedWhenIdle(): boolean {
  if (active) return true
  return !webLockHeld
}

export function invNativeStateUpToDate(): boolean {
  if (!active || !nativeStarted || !allFibersIdle()) return true
  return osNativeStateVer === currentStateVer
}
