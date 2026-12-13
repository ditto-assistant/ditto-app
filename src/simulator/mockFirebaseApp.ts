/**
 * Mock for "firebase/app" — prevents Firebase SDK initialization.
 * Aliased via Vite resolve in simulator mode.
 */

const apps: Array<{ name: string }> = []

export const initializeApp = (_options?: unknown, name = "[DEFAULT]") => {
  const app = { name }
  apps.push(app)
  return app
}

export const getApps = () => apps
export const getApp = (name = "[DEFAULT]") => {
  const app = apps.find((candidate) => candidate.name === name)
  if (!app) throw new FirebaseError("app/no-app", `Unknown app ${name}`)
  return app
}
export const deleteApp = async (app: { name: string }) => {
  const index = apps.indexOf(app)
  if (index >= 0) apps.splice(index, 1)
}
export class FirebaseError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
