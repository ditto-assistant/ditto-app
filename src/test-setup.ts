/**
 * Vitest Test Setup
 *
 * This file is loaded before all tests via vite.config.ts setupFiles.
 * It provides:
 * 1. DOM environment via jsdom (configured in vite.config.ts)
 * 2. Global mocks for Firebase and other external dependencies
 * 3. jest-dom matchers for better assertions
 */

import "@testing-library/jest-dom/vitest"
import { vi } from "vitest"

// jsdom does not implement matchMedia; hooks like useMediaQuery need it.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
})

const testLocalStorage = (() => {
  const items = new Map<string, string>()

  return {
    get length() {
      return items.size
    },
    clear: vi.fn(() => {
      items.clear()
    }),
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(items.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => {
      items.delete(key)
    }),
    setItem: vi.fn((key: string, value: string) => {
      items.set(key, String(value))
    }),
  } satisfies Storage
})()

Object.defineProperty(window, "localStorage", {
  writable: true,
  configurable: true,
  value: testLocalStorage,
})

Object.defineProperty(globalThis, "localStorage", {
  writable: true,
  configurable: true,
  value: testLocalStorage,
})

// ============================================================================
// Virtual Module Mocks
// ============================================================================

// Mock sonner-solid
vi.mock("@/lib/toast", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    custom: vi.fn(() => "custom-toast"),
    dismiss: vi.fn(),
  },
  Toaster: () => null,
}))

// Mock the virtual PWA register module (Vite plugin)
vi.mock("virtual:pwa-register", () => ({
  registerSW: vi.fn(() => ({
    onNeedRefresh: vi.fn(),
    onOfflineReady: vi.fn(),
    onRegistered: vi.fn(),
    onRegisterError: vi.fn(),
  })),
}))

// pdfjs-dist touches browser-only globals (DOMMatrix, Path2D, OffscreenCanvas)
// at import time. Components like PdfPreview pull it in, so any test that
// transitively imports such a component crashes under jsdom. Stub the package
// to no-ops — tests don't exercise PDF rendering.
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
  version: "test",
}))
vi.mock("pdfjs-dist/build/pdf.worker.mjs?url", () => ({
  default: "data:application/javascript,",
}))

// ============================================================================
// Firebase Mocks
// ============================================================================

const mockAuth = {
  onAuthStateChanged: vi.fn(() => vi.fn()), // Returns unsubscribe function
  signOut: vi.fn(() => Promise.resolve()),
  currentUser: null,
}

vi.mock("firebase/app", () => ({
  initializeApp: vi.fn(() => ({
    name: "[DEFAULT]",
    options: {},
    automaticDataCollectionEnabled: false,
  })),
  getApps: vi.fn(() => []),
  getApp: vi.fn(() => ({
    name: "[DEFAULT]",
    options: {},
  })),
}))

vi.mock("firebase/auth", () => ({
  getAuth: vi.fn(() => mockAuth),
  onAuthStateChanged: vi.fn(() => vi.fn()),
  signOut: vi.fn(() => Promise.resolve()),
  connectAuthEmulator: vi.fn(),
}))

vi.mock("@/lib/firebase", () => ({
  auth: mockAuth,
  // The sidebar account menu records the active profile (DITTO-2482).
  rememberAccountProfile: vi.fn(),
}))

vi.mock("@/firebaseConfig", () => ({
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
  getAPIBaseURL: () => "http://localhost:3400",
  getDefaultAPIBaseURL: () => "http://localhost:3400",
  getConfiguredDevAPIBaseURL: () => null,
  getDevAPIBaseOptionByURL: () => undefined,
  isDevAPIBaseSelectionEnabled: () => false,
  normalizeDevAPIBaseURL: (value: string | null | undefined) => value ?? null,
  setConfiguredDevAPIBaseURL: (value: string) => value,
  clearConfiguredDevAPIBaseURL: vi.fn(),
  DEV_API_BASE_LOCAL_STORAGE_KEY: "ditto:dev-api-base-url",
  DEV_API_BASE_QUERY_PARAMS: ["apiBase", "dittoApiBase", "stagingApi"],
  DEV_API_BASE_OPTIONS: [
    {
      id: "staging-1",
      label: "Staging 1",
      host: "staging-api.heyditto.ai",
      url: "https://staging-api.heyditto.ai",
      queryValue: "staging-api",
    },
    {
      id: "production",
      label: "Production",
      host: "api.heyditto.ai",
      url: "https://api.heyditto.ai",
      queryValue: "prod",
    },
  ],
  STAGING_API_BASE_OPTIONS: [
    {
      id: "staging-1",
      label: "Staging 1",
      host: "staging-api.heyditto.ai",
      url: "https://staging-api.heyditto.ai",
      queryValue: "staging-api",
    },
  ],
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

// jsdom does not implement scrollIntoView; Kobalte 2 menus and listboxes call
// it on keyboard navigation. Tests that assert on scrolling install their own.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

// DITTO-3034 experiment: `VITE_MARKDOWN_ENGINE=words vitest run …` runs the
// renderer suites against @pierre/words. Load it before any test renders so
// MarkdownRenderer starts on Words rather than its marked fallback.
if (import.meta.env.VITE_MARKDOWN_ENGINE === "words") {
  const { loadWords, wordsStatus } = await import("@/lib/wordsMarkdown")
  await loadWords()
  if (wordsStatus() !== "ready")
    throw new Error("VITE_MARKDOWN_ENGINE=words but Words did not load")
}
