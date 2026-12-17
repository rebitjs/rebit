import { slot } from './lifecycle.js'

// React Compiler stores one memo array per call site on the mounted component.
export function c(size: number): any[] {
  return slot(() => Array(size).fill(Symbol.for('react.memo_cache_sentinel')))
}
