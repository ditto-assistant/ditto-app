/**
 * Mock for "firebase/app" — prevents Firebase SDK initialization.
 * Aliased via Vite resolve in simulator mode.
 */

export const initializeApp = () => ({})
export class FirebaseError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
