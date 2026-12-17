type Job = () => void

// The host can supply a cooperative scheduler. In the browser, batch work
// in a microtask and let long transition renders yield between components.
interface Scheduler {
  post: (job: Job) => void
  task?: (job: Job) => void
  background: (job: Job) => void
  requestPaint: () => void
  shouldYield: () => boolean
  setStrictMode?: (replaying: boolean) => void
  flush: () => void
}
let host: Scheduler | undefined
export function scheduleTask(job: Job) {
  if (host?.task) return host.task(job)
  if (typeof MessageChannel === 'undefined') {
    const immediate = (globalThis as any).setImmediate ?? setTimeout
    immediate(job)
    return
  }
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    port2.close()
    job()
  }
  port2.postMessage(null)
}
export function configureScheduler(value: Scheduler) {
  host = value
}
// StrictMode's second invocation is a purity check within the same unit
// of work. Notify deterministic hosts without yielding between invocations.
export function strictReplay<T>(run: () => T) {
  host?.setStrictMode?.(true)
  try { return run() } finally { host?.setStrictMode?.(false) }
}
let rendering = false
let markScheduled: ((value: boolean) => void) | undefined
export function trackScheduling(mark: (value: boolean) => void) {
  markScheduled = mark
}
let deadline = Infinity
function runScheduled(job: Job) {
  const saved = rendering
  const until = deadline
  rendering = true
  markScheduled?.(true)
  deadline = performance.now() + 8
  try {
    job()
  } finally {
    rendering = saved
    markScheduled?.(saved)
    deadline = until
  }
}
export function scheduleWork(job: Job) {
  const run = () => runScheduled(job)
  if (host) host.post(run)
  else if (rendering) setTimeout(run, 0)
  else queueMicrotask(run)
}

// A browser view transition takes its new snapshot as soon as the update
// promise resolves. Keep that promise open across yielded render slices.
let frame: Job[] | undefined
export async function renderFrame(update: Job) {
  const jobs = [update]
  for (let i = 0; i < jobs.length; i++) {
    if (i) await new Promise<void>(resolve => setTimeout(resolve, 0))
    const previous = frame
    frame = jobs
    try {
      runScheduled(jobs[i])
    } finally {
      frame = previous
    }
  }
}
export function scheduleContinuation(job: Job) {
  if (frame) frame.push(job)
  else scheduleWork(job)
}
export function scheduledRender() {
  return rendering
}
export function shouldYield() {
  return rendering && (host ? host.shouldYield() : performance.now() >= deadline)
}
// Keep only the newest root render in each batch. Fewer renders also
// means a state update and new parent props can commit in a single pass.
const roots = new Map<object, Job>()
let synchronous: Map<object, Job> | undefined
export function isSyncBatch() {
  return synchronous !== undefined
}
export function scheduleRoot(owner: object, render: Job, inAct = false) {
  const batch = synchronous ?? roots
  if (batch === roots && !roots.size) {
    if (host) host.post(flushRoots)
    else if (!inAct) queueMicrotask(flushRoots)
  }
  batch.set(owner, render)
}
export function cancelRoot(owner: object) {
  roots.delete(owner)
  synchronous?.delete(owner)
}
// State updates may have posted their microtask before a subsequent root
// render. Reconcile props first so the same component sees both changes.
export function flushPendingRoots() {
  if (!host && roots.size) flushRoots()
}
function flushRoots() {
  let depth = 0
  while (roots.size) {
    const batch = [...roots.values()]
    roots.clear()
    if (++depth > 51) throw Error('Maximum update depth exceeded. This could be an infinite loop.')
    runJobs(batch)
  }
}
export function requestPaint() {
  host?.requestPaint()
}
// Native microtasks cannot be advanced by a synchronous act scope.
const hydrationJobs = new Set<Job>()
function drainHydration() {
  for (const job of hydrationJobs) {
    hydrationJobs.delete(job)
    job()
  }
}
export function scheduleHydration(job: Job) {
  if (host) {
    // Let the shell paint, then prioritize updates to interactive content
    // over hydration of the next server boundary.
    if (!rendering) host.post(requestPaint)
    host.background(() => {
      runScheduled(job)
      requestPaint()
    })
  } else {
    hydrationJobs.add(job)
    if (hydrationJobs.size === 1) queueMicrotask(drainHydration)
  }
}
export function schedulePassive(job: Job) {
  if (host) {
    host.requestPaint()
    host.post(job)
  } else queueMicrotask(job)
}
export function syncBatch<T>(fn: (() => T) | undefined, onCommit: Job): T {
  const previous = synchronous
  const batch = (synchronous = new Map<object, Job>())
  try {
    return fn?.() as T
  } finally {
    synchronous = previous
    if (batch.size) {
      onCommit()
      runJobs([...batch.values()])
    }
  }
}
export function throwCollected(errors: unknown[]): never {
  if (typeof AggregateError === 'function') throw new AggregateError(errors)
  for (const error of errors.slice(1))
    setTimeout(() => {
      throw error
    }, 0)
  throw errors[0]
}
export function runJobs(jobs: Job[]) {
  let failures: unknown[] | undefined
  for (const job of jobs) {
    try {
      job()
    } catch (error) {
      ;(failures ??= []).push(error)
    }
  }
  if (failures?.length === 1) throw failures[0]
  if (failures) throwCollected(failures)
}
export function flushWork() {
  flushRoots()
  host?.flush()
  drainHydration()
}
