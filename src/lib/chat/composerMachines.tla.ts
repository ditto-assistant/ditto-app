/**
 * Formal TLA-ts spec for `src/lib/chat/composerMachines.ts`.
 *
 * Imports the real production state-machine functions directly and drives them
 * over `FormalDomSurface` to verify the DITTO-2108 send/IME/turn invariants.
 */

import { FormalDomSurface } from "../../tla/env/dom.ts"
import {
  composerModeFor,
  draftStateFor,
  sendControlFor,
  turnStateFor,
} from "./composerMachines.ts"

const dom = new FormalDomSurface()
let submitting = false
let waiting = false
let streaming = false
let flashedLiveOnSend = false

export function focusComposer(): void {
  dom.focus()
}

export function blurComposer(): void {
  dom.blur()
}

export function typeText(): void {
  dom.typeText()
}

export function clearText(): void {
  dom.clearText()
}

export function startComposition(): void {
  dom.compositionStart()
}

export function endCompositionWithText(): void {
  dom.compositionEnd(true)
}

export function endCompositionEmpty(): void {
  dom.compositionEnd(false)
}

/**
 * Synchronous send: draft clears and turn enters `submitting` in one atomic
 * step so no frame ever exposes an empty+idle composer ("Live" button flash).
 */
export function sendMessage(): void {
  const draft = draftStateFor({
    hasContent: dom.hasContent,
    composing: dom.composing,
  })
  const turn = turnStateFor({ submitting, waiting, streaming })
  const control = sendControlFor(draft, turn)
  if (control.action !== "send") return
  dom.clearText()
  submitting = true
  const nextDraft = draftStateFor({
    hasContent: dom.hasContent,
    composing: dom.composing,
  })
  const nextTurn = turnStateFor({ submitting, waiting, streaming })
  if (sendControlFor(nextDraft, nextTurn).action === "live") {
    flashedLiveOnSend = true
  }
}

export function serverTakesTurn(): void {
  if (!submitting) return
  submitting = false
  waiting = true
}

export function streamStarts(): void {
  if (!waiting) return
  waiting = false
  streaming = true
}

export function turnFinishes(): void {
  if (!submitting && !waiting && !streaming) return
  submitting = false
  waiting = false
  streaming = false
}

export function invNoLiveFlashOnSend(): boolean {
  return !flashedLiveOnSend
}

export function invCommitsWordIffComposing(): boolean {
  const draft = draftStateFor({
    hasContent: dom.hasContent,
    composing: dom.composing,
  })
  const turn = turnStateFor({ submitting, waiting, streaming })
  const control = sendControlFor(draft, turn)
  return control.commitsWordFirst === dom.composing
}

export function invControlMatchesDraftAndTurn(): boolean {
  const draft = draftStateFor({
    hasContent: dom.hasContent,
    composing: dom.composing,
  })
  const turn = turnStateFor({ submitting, waiting, streaming })
  const control = sendControlFor(draft, turn)
  const mode = composerModeFor(control)
  if (draft !== "empty") {
    return control.action === "send" && mode === "ready"
  }
  if (turn !== "idle") {
    return control.action === "stop" && mode === "stop"
  }
  return control.action === "live" && mode === "idle"
}
