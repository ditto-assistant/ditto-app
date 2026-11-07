# Timing Instrumentation

## Basic Pattern

Add temporary console.log timing to identify slow operations:

```typescript
const startTime = performance.now()
console.log(`[PERF] ComponentName mounting...`)

someAsyncOperation().then(() => {
  console.log(
    `[PERF] Operation completed: ${(performance.now() - startTime).toFixed(1)}ms`
  )
})
```

## Auth State Timing (Firebase)

```typescript
const authProviderStart = performance.now()
console.log(`[PERF] AuthProvider mounting...`)

auth.onAuthStateChanged((user) => {
  console.log(
    `[PERF] Auth state changed: ${(performance.now() - authProviderStart).toFixed(1)}ms`,
    user ? "user present" : "no user"
  )
})
```

## Paint Timing Measurement

**Critical**: Paint metrics only record when tab is visible.

```typescript
// Ensure tab is visible before measuring
if (document.visibilityState === "visible") {
  const paintEntries = performance.getEntriesByType("paint")
  const fcp = paintEntries.find((e) => e.name === "first-contentful-paint")
  console.log(`[PERF] FCP: ${fcp?.startTime.toFixed(1)}ms`)
}
```

## Memory Measurement

```typescript
// Take baseline immediately after load
const baseline = performance.memory?.usedJSHeapSize

// After interactions
const current = performance.memory?.usedJSHeapSize
const delta = ((current - baseline) / 1024 / 1024).toFixed(2)
console.log(`[PERF] Memory delta: ${delta}MB`)
```

## Script Duration Analysis

Use Performance Timeline in DevTools:

1. Open Performance tab
2. Record page load
3. Look at "Scripting" time in summary
4. Compare between implementations (React vs SolidJS showed 7.6x difference)

## Best Practices

1. **Use `[PERF]` prefix** for easy filtering in console
2. **Remove before production** - these are debugging aids only
3. **Measure cold loads** - hard refresh with `Cmd+Shift+R`
4. **Multiple runs** - React metrics varied 190-1,178ms; document ranges
5. **Both tabs visible** - for comparing two versions

## Real Example: Auth Blocking Diagnosis

```
[PERF] AuthProvider mounting...
[PERF] Auth state changed: 20342.5ms, user present
```

This revealed Firebase auth was competing with service worker for IndexedDB access.

**Fix**: Defer service worker registration with `requestIdleCallback`
