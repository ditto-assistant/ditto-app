// Firebase initialization and auth setup

import { initializeApp } from "firebase/app"
import { getAuth } from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"

// Performance timing
const firebaseInitStart = performance.now()

// Initialize Firebase
const app = initializeApp(firebaseConfig)
console.log(
  `[PERF] Firebase initializeApp: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
)

export const auth = getAuth(app)
console.log(
  `[PERF] Firebase getAuth: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
)
