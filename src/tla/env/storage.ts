/**
 * Formal bounded Web Storage (`localStorage` / `sessionStorage`) model for
 * TLA-ts specs.
 *
 * Models cross-window shared key-value storage with explicit availability
 * toggling (private mode / quota errors) and a monotonic revision counter so
 * specs can check stale-write races across browser tabs, popups, and reloads.
 */

export interface FormalStorageEntry {
  key: string
  value: string
}

export class FormalStorage {
  available: boolean
  revision: number
  entries: FormalStorageEntry[]
  maxEntries: number
  maxRevision: number

  constructor(maxEntries = 4, maxRevision = 8) {
    this.available = true
    this.revision = 0
    this.entries = []
    this.maxEntries = maxEntries
    this.maxRevision = maxRevision
  }

  setAvailable(next: boolean): void {
    this.available = next
  }

  getItem(key: string): string | null {
    if (!this.available) return null
    for (let i = 0; i < this.entries.length; i += 1) {
      if (this.entries[i].key === key) return this.entries[i].value
    }
    return null
  }

  setItem(key: string, value: string): boolean {
    if (!this.available) return false
    for (let i = 0; i < this.entries.length; i += 1) {
      if (this.entries[i].key === key) {
        this.entries[i] = { key, value }
        if (this.revision < this.maxRevision) this.revision = this.revision + 1
        return true
      }
    }
    if (this.entries.length >= this.maxEntries) return false
    this.entries.push({ key, value })
    if (this.revision < this.maxRevision) this.revision = this.revision + 1
    return true
  }

  removeItem(key: string): boolean {
    if (!this.available) return false
    for (let i = 0; i < this.entries.length; i += 1) {
      if (this.entries[i].key === key) {
        this.entries.splice(i, 1)
        if (this.revision < this.maxRevision) this.revision = this.revision + 1
        return true
      }
    }
    return true
  }

  has(key: string): boolean {
    return this.getItem(key) !== null
  }

  clear(): void {
    if (!this.available) return
    this.entries = []
    if (this.revision < this.maxRevision) this.revision = this.revision + 1
  }
}
