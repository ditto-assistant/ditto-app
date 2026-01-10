import { Component, createResource, JSX, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { ModalId } from "@/hooks/useModal"

export interface LazyModalProps<T extends Component> {
  id: ModalId
  title: string
  icon?: JSX.Element
  skeleton: JSX.Element
  load: () => Promise<{ default: T }>
}

/**
 * LazyModal - A wrapper for lazy-loaded modal content.
 *
 * Shows the modal shell (header, title, close button) instantly while
 * displaying a skeleton fallback until the lazy chunk loads.
 *
 * Uses createResource with suspense:false so that only the chunk load
 * triggers the skeleton, NOT internal data fetches from solid-query.
 *
 * Usage:
 * ```tsx
 * <LazyModal
 *   id="memories"
 *   title="Memories"
 *   skeleton={<MemoriesSkeleton />}
 *   load={() => import("./MemoriesDashboard/MemoriesDashboardContent")}
 * />
 * ```
 */
export default function LazyModal<T extends Component>(
  props: LazyModalProps<T>
) {
  const [mod] = createResource(props.load, { suspense: false })

  return (
    <Modal id={props.id} title={props.title} icon={props.icon}>
      <Show when={mod()} fallback={props.skeleton}>
        {(m) => {
          const Content = m().default
          return <Content />
        }}
      </Show>
    </Modal>
  )
}
