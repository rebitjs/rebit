import type {} from 'react'
import type { ReadonlySignal } from './dist/signals.js'
import type * as hooks from './dist/signal-hooks.js'

// Only opt-in applications should accept signals as React children.
// A plain object with a value property is not a signal.
declare const signalBrand: unique symbol
declare module './dist/signals.js' {
  interface ReadonlySignal<T> { readonly [signalBrand]: true }
  interface Signal<T> extends ReadonlySignal<T> {}
}

declare module 'react' {
  export const useSignal: typeof hooks.useSignal
  export const useComputed: typeof hooks.useComputed
  interface DO_NOT_USE_OR_YOU_WILL_BE_FIRED_EXPERIMENTAL_REACT_NODES {
    rebitSignal: ReadonlySignal<unknown>
  }
}
