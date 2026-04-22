// Firebase initialization and auth setup

import { Capacitor } from "@capacitor/core"
import { initializeApp } from "firebase/app"
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  initializeAuth,
} from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"

// Initialize Firebase
const app = initializeApp(firebaseConfig)

// On native Capacitor platforms (iOS/Android WKWebView/WebView), use
// browserLocalPersistence (localStorage) instead of the default IndexedDB.
// localStorage is synchronous and resolves immediately, so onAuthStateChanged
// fires right away rather than hanging while IndexedDB opens.
// On web, getAuth() uses the default browser persistence.
export const auth = Capacitor.isNativePlatform()
  ? initializeAuth(app, {
      persistence: browserLocalPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    })
  : getAuth(app)
