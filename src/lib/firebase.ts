// Firebase initialization and auth setup

import { Capacitor } from "@capacitor/core"
import { initializeApp } from "firebase/app"
import { getAuth, indexedDBLocalPersistence, initializeAuth } from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"

// Initialize Firebase
const app = initializeApp(firebaseConfig)

// On native Capacitor platforms, use initializeAuth with explicit IndexedDB
// persistence so onAuthStateChanged fires reliably inside the native WebView.
// On web, getAuth() uses the default browser persistence.
export const auth = Capacitor.isNativePlatform()
  ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
  : getAuth(app)
