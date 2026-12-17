// The production React API has no act. Upstream's internal test utilities
// still need to drain the mock scheduler and its queued microtasks.
import { inAct } from '../../dist/lifecycle.js'
import { flushWork } from '../../dist/scheduler.js'
import { flushHydration } from '../../dist/hydrate.js'
import { flushUpdates } from '../../dist/runtime.js'

function flush() {
  flushWork()
  flushHydration()
  flushUpdates(undefined, true)
}
export function act(fn) {
  return inAct(async () => {
    const value = fn()
    const result = value && typeof value.then === 'function' ? await value : value
    flush()
    await Promise.resolve()
    flush()
    return result
  })
}
