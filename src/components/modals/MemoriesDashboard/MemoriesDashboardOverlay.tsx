import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import Modal from "@/components/modals/Modal"
import MemoriesDashboardContent from "./MemoriesDashboardContent"
import "@/components/modals/MemoryNetwork.css"

export default function MemoriesDashboardOverlay() {
  return (
    <Modal id="memories" title="Neural Memory Network">
      <MemoriesDashboardContent />
    </Modal>
  )
}
