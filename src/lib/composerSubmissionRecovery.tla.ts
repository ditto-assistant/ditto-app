/**
 * Formal TLA-ts spec for `src/lib/composerSubmissionRecovery.ts`.
 *
 * Models `createComposerRevisionTracker` lease/ownership semantics across
 * scope switches, field edits, edit-then-revert (typing then deleting), and
 * `cancellationWasConfirmed` terminal outcome classification.
 */

import { cancellationWasConfirmed } from "./composerSubmissionRecovery.ts"

const MAX_REVISIONS = 5

type Scope = "s1" | "s2"
type TextVal = "" | "a" | "b"
type AttachVal = 0 | 1

// Current live composer draft
let scope: Scope = "s1"
let text: TextVal = ""
let images: AttachVal = 0
let replyTo: TextVal = ""

// Tracker state (faithful to createComposerRevisionTracker)
let hasPrevious = false
let prevText: TextVal = ""
let prevImages: AttachVal = 0
let prevReplyTo: TextVal = ""

let trackerScope = ""
let epoch = 0
let revision = 0
let fieldTextRev = 0
let fieldImagesRev = 0
let fieldReplyToRev = 0

// In-flight submission lease snapshot
let hasLease = false
let leaseScope = ""
let leaseEpoch = 0
let leaseRevision = 0
let leaseTextRev = 0

// Ghost variables to verify key safety properties
let editedSinceLease = false
let textEditedSinceLease = false
let scopeSwitchedSinceLease = false
let staleConsumeHappened = false
let staleTextRestoreHappened = false
let badCancelConfirmation = false

function observeCurrent(): void {
  if (revision >= MAX_REVISIONS) return
  const scopeChanged = trackerScope !== scope
  const textChanged = !hasPrevious || prevText !== text
  const imagesChanged = !hasPrevious || prevImages !== images
  const replyToChanged = !hasPrevious || prevReplyTo !== replyTo

  if (scopeChanged || textChanged || imagesChanged || replyToChanged) {
    revision = revision + 1
    trackerScope = scope
    if (scopeChanged) {
      epoch = epoch + 1
    }
    if (scopeChanged || textChanged) fieldTextRev = revision
    if (scopeChanged || imagesChanged) fieldImagesRev = revision
    if (scopeChanged || replyToChanged) fieldReplyToRev = revision

    hasPrevious = true
    prevText = text
    prevImages = images
    prevReplyTo = replyTo
  }
}

function sameScope(): boolean {
  return hasLease && leaseScope === trackerScope && leaseEpoch === epoch
}

function ownsLease(): boolean {
  return sameScope() && leaseRevision === revision
}

function ownsTextField(): boolean {
  return sameScope() && leaseTextRev === fieldTextRev
}

export function initObserve(): void {
  if (hasPrevious) return
  observeCurrent()
}

export function editTextA(): void {
  if (!hasPrevious || revision >= MAX_REVISIONS || text === "a") return
  text = "a"
  observeCurrent()
  if (hasLease) {
    editedSinceLease = true
    textEditedSinceLease = true
  }
}

export function clearText(): void {
  if (!hasPrevious || revision >= MAX_REVISIONS || text === "") return
  text = ""
  observeCurrent()
  if (hasLease) {
    editedSinceLease = true
    textEditedSinceLease = true
  }
}

export function toggleImage(): void {
  if (!hasPrevious || revision >= MAX_REVISIONS) return
  images = images === 0 ? 1 : 0
  observeCurrent()
  if (hasLease) {
    editedSinceLease = true
  }
}

export function switchScope(): void {
  if (!hasPrevious || revision >= MAX_REVISIONS) return
  scope = scope === "s1" ? "s2" : "s1"
  observeCurrent()
  if (hasLease) {
    editedSinceLease = true
    textEditedSinceLease = true
    scopeSwitchedSinceLease = true
  }
}

export function takeLease(): void {
  if (!hasPrevious || hasLease) return
  hasLease = true
  leaseScope = trackerScope
  leaseEpoch = epoch
  leaseRevision = revision
  leaseTextRev = fieldTextRev
  editedSinceLease = false
  textEditedSinceLease = false
  scopeSwitchedSinceLease = false
}

export function attemptConsumeLease(): void {
  if (!hasLease) return
  if (ownsLease()) {
    if (editedSinceLease || scopeSwitchedSinceLease) {
      staleConsumeHappened = true
    }
    hasLease = false
  }
}

export function attemptRestoreTextField(): void {
  if (!hasLease) return
  if (ownsTextField()) {
    if (textEditedSinceLease || scopeSwitchedSinceLease) {
      staleTextRestoreHappened = true
    }
    hasLease = false
  }
}

export function checkCancellationAcceptedNotConfirmed(): void {
  // An accepted cancel command without a terminal canceled/stopped event is NOT confirmed.
  const confirmed = cancellationWasConfirmed({
    command: { disposition: "accepted" },
    event: { status: "running" },
  })
  if (confirmed) {
    badCancelConfirmation = true
  }
}

export function checkCancellationTerminalConfirmed(): void {
  const c1 = cancellationWasConfirmed({
    command: { disposition: "canceled" },
    event: null,
  })
  const c2 = cancellationWasConfirmed({
    command: null,
    event: { status: "stopped" },
  })
  if (!c1 || !c2) {
    badCancelConfirmation = true
  }
}

export function invNoStaleConsumeAfterEditOrSwitch(): boolean {
  return !staleConsumeHappened
}

export function invNoStaleTextRestoreAfterTextEditOrSwitch(): boolean {
  return !staleTextRestoreHappened
}

export function invFieldRevisionsBoundedByRevision(): boolean {
  return (
    fieldTextRev <= revision &&
    fieldImagesRev <= revision &&
    fieldReplyToRev <= revision
  )
}

export function invEpochNeverExceedsRevision(): boolean {
  return epoch <= revision
}

export function invCancellationConfirmationSound(): boolean {
  return !badCancelConfirmation
}
