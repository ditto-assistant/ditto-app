/**
 * Bun Test Setup
 *
 * This file is preloaded before all tests via bunfig.toml.
 * It provides:
 * 1. DOM environment via happy-dom (required for SolidJS Testing Library)
 * 2. Global mocks for Firebase and other external dependencies
 * 3. SolidJS effect flushing utilities for testing
 *
 * Note: happy-dom is the minimal DOM implementation needed for testing.
 * Bun provides native Web APIs (File, fetch, Request, Response) but not DOM.
 */

import { mock } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

// Register happy-dom globals (document, window, etc.)
GlobalRegistrator.register()

// ============================================================================
// SolidJS Testing Utilities
// ============================================================================

/**
 * Flush all pending microtasks to allow SolidJS effects to run.
 * SolidJS schedules effects via queueMicrotask, so we need to flush
 * the microtask queue to ensure effects have executed.
 */
export async function flushEffects(): Promise<void> {
  // Flush multiple rounds of microtasks to handle nested effects
  for (let i = 0; i < 3; i++) {
    await Promise.resolve()
  }
}
// Make flushEffects available globally for tests
;(globalThis as unknown as { flushEffects: typeof flushEffects }).flushEffects =
  flushEffects

// Ensure document.body exists for React Testing Library
if (
  typeof document !== "undefined" &&
  document.documentElement &&
  !document.body
) {
  const body = document.createElement("body")
  document.documentElement.appendChild(body)
}

// ============================================================================
// Virtual Module Mocks
// ============================================================================

// Mock sonner-solid to avoid SolidJS module resolution issues in tests
// This prevents the "Export named 'use' not found" error from solid-js/web/dist/server.js
mock.module("sonner-solid", () => ({
  toast: {
    error: mock(() => {}),
    success: mock(() => {}),
    info: mock(() => {}),
    warning: mock(() => {}),
  },
  Toaster: () => null,
}))

// Mock the virtual PWA register module (Vite plugin)
mock.module("virtual:pwa-register", () => ({
  registerSW: mock(() => ({
    onNeedRefresh: mock(),
    onOfflineReady: mock(),
    onRegistered: mock(),
    onRegisterError: mock(),
  })),
}))

// ============================================================================
// Firebase Mocks
// ============================================================================

const mockAuth = {
  onAuthStateChanged: mock(() => mock(() => {})), // Returns unsubscribe function
  signOut: mock(() => Promise.resolve()),
  currentUser: null,
}

// Mock Firebase at package level BEFORE any imports
mock.module("firebase/app", () => ({
  initializeApp: mock(() => ({
    name: "[DEFAULT]",
    options: {},
    automaticDataCollectionEnabled: false,
  })),
  getApps: mock(() => []),
  getApp: mock(() => ({
    name: "[DEFAULT]",
    options: {},
  })),
}))

mock.module("firebase/auth", () => ({
  getAuth: mock(() => mockAuth),
  onAuthStateChanged: mock(() => mock(() => {})),
  signOut: mock(() => Promise.resolve()),
  connectAuthEmulator: mock(() => {}),
}))

// Mock the wrapper modules
mock.module("@/lib/firebase", () => ({
  auth: mockAuth,
}))

mock.module("@/firebaseConfig", () => ({
  firebaseConfig: {
    apiKey: "test-key-for-testing-only-do-not-use-in-production",
    authDomain: "test.firebaseapp.com",
    projectId: "test-project",
    storageBucket: "test.appspot.com",
    messagingSenderId: "123456789",
    appId: "test-app-id",
    measurementId: "G-TEST123",
  },
  BASE_URL: "http://localhost:3400",
  routes: {
    checkoutSession: "http://localhost:3400/v1/stripe/checkout-session",
    createPortalSession: "http://localhost:3400/v1/stripe/portal-session",
    promptStatus: () => "http://localhost:3400/api/v2/users/test/prompt/status",
    promptStop: () => "http://localhost:3400/api/v2/users/test/prompt/stop",
    promptV2: "http://localhost:3400/api/v2/prompt",
    personalitySyncStatus: () =>
      "http://localhost:3400/api/v3/users/test/personality-sync-status",
    syncStatus: () => "http://localhost:3400/api/v3/users/test/sync-status",
    whatsNewPreferences: () =>
      "http://localhost:3400/api/v3/users/test/app-preferences/whats-new",
  },
}))
