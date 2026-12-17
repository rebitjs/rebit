import { onInterrupt, slot } from './lifecycle.js'
import { scheduledRender } from './scheduler.js'

// React Compiler stores one memo array per call site on the mounted component.
export function c(size: number): any[] {
  const cache = slot(() => Array(size).fill(Symbol.for('react.memo_cache_sentinel')))
  if (scheduledRender()) {
    const previous = cache.slice()
    onInterrupt(() => { for (let i = 0; i < size; i++) cache[i] = previous[i] })
  }
  return cache
}

export default { c }
