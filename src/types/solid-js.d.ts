// SolidJS JSX type extensions for tsgo compatibility
// These extend the built-in SolidJS types with additional properties

import "solid-js"

declare module "solid-js" {
  namespace JSX {
    // Extend ExplicitProperties to support prop:* attributes on all elements
    interface ExplicitProperties {
      value?: string | number | readonly string[]
      checked?: boolean
      selected?: boolean
      innerHTML?: string
      textContent?: string
      innerText?: string
    }
  }
}
