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

// ============================================================================
// Virtual Module Mocks
// ============================================================================

// Mock sonner-solid
vi.mock("sonner-solid", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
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
