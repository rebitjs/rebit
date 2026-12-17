import { current } from './lifecycle.js'
import { runtime } from './runtime.js'
import type { ReadonlySignal, Signal } from './signals.js'

// Keep runtime property reads inside the hooks so unused exports cost nothing.
export function useSignal<T>(initial: T): Signal<T> {
  return current?.root.server ? runtime.signal(initial) : runtime.useSignal(initial)
}

export function useComputed<T>(compute: () => T): ReadonlySignal<T> {
  return current?.root.server ? runtime.computed(compute) : runtime.useComputed(compute)
}
