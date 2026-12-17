import { renderer } from './exotic.js'
import { development, warnIterator, warnFunctionChild, warnLegacy, classWarning, renderWithHooks, setElementOwner } from './development.js'
import { flushUpdates, runtime } from './runtime.js'
import {
  throwCollected,
  runJobs,
  shouldYield,
  scheduleWork,
  strictReplay,
  schedulePassive,
  scheduleContinuation,
  scheduledRender,
} from './scheduler.js'
import { currentPortal } from './events.js'
import { renderFragment, type FragmentInstance } from './fragment.js'
import { useContext, renderProvider } from './hooks.js'
import * as builtins from './builtins.js'
import { ViewTransition } from './transitions.js'
import { Activity } from './visibility.js'
import { Profiler, StrictMode, Suspense, renderClass } from './components.js'
import type { View } from './transitions.js'
import { isThenable, readPromise } from './resources.js'
import { Fragment, validateKeys, type VNode } from './jsx-runtime.js'
import { descendant, position, treePath, type Positioned } from './tree-id.js'
import { hidden, observe, type Visibility } from './visibility.js'
export { isThenable }

type Job = () => void
export type Phase = 'insertion' | 'layout' | 'passive'
const phases = ['insertion', 'layoutCleanup', 'layout', 'profile', 'passiveCleanup', 'passive'] as const
type Queue = typeof phases[number]
export interface RootOptions {
  unstable_strictMode?: boolean
  identifierPrefix?: string
  onUncaughtError?: (error: unknown, info: { componentStack: string }) => void
  onCaughtError?: (error: unknown, info: { componentStack: string; errorBoundary: unknown }) => void
  onRecoverableError?: (error: unknown, info: { componentStack: string }) => void
}
export const profileRoot = Symbol('profileRoot')
export interface Owner extends RootOptions {
  [profileRoot]?: typeof beginProfile
  container?: Node
  action?: import('./actions.js').ActionGroup
  resumeTransition?: Job
  suspendedTransition?: boolean
  revision?: number
  replaying?: boolean
  clearFailedTree?: Job
  interrupt?: (changed?: Scope) => void
  resource?: (asset: import('./head.js').Resource) => void
  server?: boolean
  hostFailure?: { cause: unknown }
  transitionError?: { cause: unknown }
  transitioning?: boolean
  hydration?: {
    checkRemaining?: Job
    recoverMismatch?: (notify: Job) => void
    interrupted?: { cause: unknown }
    claimed?: Node[]
    caught?: Scope
    replacing?: boolean
    update?: Job[]
    retries?: Job[]
    detached?: boolean
  }
  mismatch?: boolean
  pendingShell?: () => void
  boundaries?: Set<Job>
  recovery?: { caught?: boolean; waiting?: PromiseLike<unknown> }
  hydratable?: boolean
  hydrating?: boolean
}
export class Scope {
  constructor(
    readonly container?: Node,
    readonly retry?: (abandon?: boolean) => void,
    readonly lookup?: (start?: boolean) => Node | undefined
  ) {
    if (development) {
      this.strict = current?.strict ?? getOwner().unstable_strictMode
      this.replayMount = current?.replayMount ?? getOwner().unstable_strictMode
    }
    this.view = current?.view
    this.visibility = current?.visibility
    this.fragment = current?.fragment
  }
  portal = currentPortal()
  parent = current
  root: Owner = getOwner()
  // Cold fields stay absent on components that never need them.
  declare promises?: PromiseLike<any>[]
  declare promiseIndex?: number
  declare hookOrder?: string[]
  declare renderingHooks?: string[]
  declare profile?: {
    id: string; onRender: Function; mounted: boolean; started?: number; nested?: boolean
    actual: number; base: number
  }
  declare timer?: { started?: number; children: number; stop: Job; start: (s: Scope) => void }
  declare debugOwner?: Scope | null
  declare debugProps?: VNode['props']
  declare stateNode?: object
  declare refreshing?: boolean
  declare strict?: boolean
  declare replayMount?: boolean
  declare path?: string
  declare idCount?: number
  declare failedRender?: boolean
  declare generation?: number
  declare finishHydration?: Job
  view: View | undefined
  visibility: Visibility | undefined
  fragment: FragmentInstance | undefined
  declare repeating?: boolean
  declare rerender?: boolean
  declare classRender?: boolean
  declare provisional?: boolean
  previous?: Scope
  cursor = 0
  slots?: unknown[]
  declare effects?: [Queue, Job][]
  declare reserved?: Record<Queue, Job[]>
  declare enclosing?: Record<Queue, Job[]>
  disposers?: Job[]
  declare provider?: { context: unknown; data: { value: any } }
  declare capture?: (error: unknown, stack: string, render: boolean, preview: boolean) => void
  declare rewind?: Job
  declare handling?: boolean
  declare preview?: boolean
  declare suspend?: (pending: PromiseLike<unknown>, retry?: Job) => void
  declare asyncResult?: { vnode: VNode; promise: PromiseLike<unknown> }
  declare waiting?: PromiseLike<unknown>
  declare stopWaiting?: Job
  declare completed?: Job
  declare deferUntilSettled?: () => boolean
  disposed = false
  name?: string
}
export let current: Scope | undefined
let owner: Owner = {}
export function getOwner(): Owner {
  return current?.root ?? owner
}
let serial = 0
export function nextId(s: Scope) {
  const prefix = '_' + (s.root.identifierPrefix ?? '')
  if (!s.root.hydrating && !s.root.server) return prefix + 'r_' + (serial++).toString(32) + '_'
  const index = s.idCount ?? 0
  s.idCount = index + 1
  const base = s.path ? BigInt('0b' + s.path).toString(32) : '0'
  return prefix + 'R_' + base + (index ? 'H' + index.toString(32) : '') + '_'
}
export function withOwner<T>(root: Owner, fn: () => T): T {
  const previous = owner,
    parent = current
  owner = root
  current = undefined
  try {
    return fn()
  } finally {
    owner = previous
    current = parent
    if (development) setElementOwner(parent)
  }
}
// A suspended server task resumes under the providers at its original
// position, even if a different request rendered in between.
export function withParent<T>(parent: Scope | undefined, fn: () => T) {
  const previous = current
  current = parent
  if (development) setElementOwner(parent)
  try {
    return fn()
  } finally {
    current = previous
    if (development) setElementOwner(previous)
  }
}
export function scope(): Scope {
  if (!current) throw Error('Hooks must run inside a function component')
  return current
}
export function slot<T>(init: () => T): T {
  const s = scope(),
    slots = (s.slots ??= [])
  const i = s.cursor++
  if (slots.length === i) {
    if (s.repeating) throw Error('Rendered more hooks than during the previous render.')
    slots.push(init())
  }
  return slots[i] as T
}

const emptyQueues = (): Record<Queue, Job[]> => ({
  insertion: [], layoutCleanup: [], layout: [], profile: [], passiveCleanup: [], passive: [],
})
let queues = emptyQueues()
// Paused work owns its effects. A scheduled continuation restores them only
// if it still belongs to the current render of this root.
let unfinished: Scope[] | undefined
// A scheduled render can yield after updating an existing host leaf. Keep
// its writes with the pending commit so cancellation drops them as a unit.
let mutations: Job[] | undefined
let rollbacks: Job[] | undefined
let pauses: Job[] | undefined
let resumes: Job[] | undefined
export function onYield(pause: Job, resume: Job) {
  ;(pauses ??= []).push(pause)
  ;(resumes ??= []).push(resume)
}
export function isCommitted(node: Node) {
  return node.isConnected || !!(current?.root ?? owner).container?.contains(node)
}
export function stageMutation(apply: Job) {
  ;(mutations ??= []).push(apply)
}
export function onInterrupt(undo: Job) {
  ;(rollbacks ??= []).push(undo)
}
// A concurrent render can observe two versions of an external store.
// Check its reads before exposing any of the staged writes to the DOM.
type StoreRead = { owner: Scope; changed: () => boolean }
let storeReads: StoreRead[] | undefined
let retryingStores = false
export function checkStore(owner: Scope, changed: () => boolean) {
  if (!retryingStores) (storeReads ??= []).push({ owner, changed })
}
function verifyStores() {
  const reads = storeReads
  storeReads = undefined
  if (!reads) return
  let stale = false
  for (const { owner, changed } of reads) {
    if (!owner.disposed && changed()) {
      owner.retry?.()
      stale = true
    }
  }
  if (stale) {
    retryingStores = true
    try { runtime.flushSync() } finally { retryingStores = false }
  }
}
let freshScopes: Scope[] | undefined
function continueRender(scopes: Scope[]) {
  const root = scopes[0].root
  const revision = root.revision
  const transition = root.transitioning
  const restart = transition && root.resumeTransition
  const writes = mutations
  const undo = rollbacks
  mutations = rollbacks = undefined
  const pause = pauses, resume = resumes
  pauses = resumes = undefined
  if (pause) for (let i = pause.length - 1; i >= 0; i--) pause[i]()
  const captures = snapshots
  snapshots = []
  const reads = storeReads
  storeReads = undefined
  const mounted = freshScopes
  freshScopes = undefined
  const cancel = (root.interrupt = (changed?: Scope) => {
    root.interrupt = undefined
    if (undo) for (let i = undo.length - 1; i >= 0; i--) undo[i]()
    if (mounted) for (const scope of mounted) {
      scope.retry?.(true)
      if (!scope.disposed) dispose(scope)
    }
    // State queues rebase their own updates. Only a separate root.render
    // needs to be resubmitted when an urgent state update interrupts it.
    if (changed && restart)
      scheduleWork(() => {
        if (changed.disposed || revision !== root.revision) return
        restart()
      })
  })
  const effects = queues
  queues = emptyQueues()
  scheduleContinuation(() => {
    if (revision !== root.revision || root.interrupt !== cancel) return
    root.interrupt = undefined
    mutations = writes
    rollbacks = undo
    pauses = pause
    resumes = resume
    if (resume) runJobs(resume)
    snapshots = captures
    storeReads = reads
    freshScopes = mounted
    for (const phase of phases) {
      for (const job of effects[phase]) queues[phase].push(job)
    }
    root.transitioning = transition
    try {
      for (const s of scopes) if (!s.disposed) s.retry?.()
      flushUpdates()
    } finally { root.transitioning = false }
  })
}
export function enqueue(phase: Queue, job: Job) {
  queues[phase].push(job)
}
export function afterRender(phase: Queue, job: Job) {
  const s = scope()
  if (!s.root.server) (s.effects ??= []).push([phase, job])
}
function drain(phase: Queue) {
  const jobs = queues[phase]
  queues[phase] = []
  runJobs(jobs)
}
let interrupted = false
export function retryBeforeCommit(s: Scope) {
  interrupted = true
  s.retry?.()
}
function needsRetry() {
  const retry = interrupted
  interrupted = false
  return retry
}
export let actRevision = 0
export let acting = 0
const actErrors: unknown[] = []
export function warnOutsideAct(s: Scope) {
  if (acting) actRevision++
  if (acting || current || s.disposed || !(globalThis as any).IS_REACT_ACT_ENVIRONMENT) return
  const name = s.name || 'Anonymous'
  console.error('An update to ' + name + ' inside a test was not wrapped in act(...).\n\n' +
    'When testing, code that causes React state updates should be wrapped into act(...):\n\n' +
    'act(() => {\n  /* fire events that update state */\n});\n/* assert on the output */\n\n' +
    "This ensures that you're testing the behavior the user would see in the browser. Learn more at https://react.dev/link/wrap-tests-with-act\n    at " + name)
}
const scopes = new Set<{ overlap: boolean }>()
export function startAct() {
  const token = { overlap: false }
  scopes.add(token)
  acting++
  return {
    get outermost() { return acting === 1 },
    finish() {
      if (!scopes.has(token)) return
      // An earlier scope finishing before a later one indicates overlapping calls.
      let found = false
      for (const other of scopes) {
        if (other === token) found = true
        else if (found) token.overlap = other.overlap = true
      }
      scopes.delete(token)
      acting--
      if (token.overlap)
        console.error('You seem to have overlapping act() calls, this is not supported. Be sure to await previous act() calls before making a new one.')
      if (actErrors.length === 1) throw actErrors.pop()
      if (actErrors.length) throwCollected(actErrors.splice(0))
    },
  }
}
export async function inAct<T>(job: () => Promise<T>) {
  acting++
  try {
    const result = await job()
    if (actErrors.length === 1) throw actErrors.pop()
    if (actErrors.length) throwCollected(actErrors.splice(0))
    return result
  } finally {
    acting--
    if (!acting) actErrors.length = 0
  }
}
export let committing = false
// A failed render is retried once from the outermost in-progress render.
// Invalidate the path in parent-first order so identical children and memo
// bailouts cannot hide the failing component. Commit errors never replay.
const replays = new Map<Owner, Set<Scope>>()
const failedRoots = new Set<Owner>()
let recovering = false
function retryRender(s: Scope) {
  let path = replays.get(s.root)
  if (!path) replays.set(s.root, (path = new Set()))
  const chain = [s]
  while (s.previous) chain.push((s = s.previous))
  for (const entry of chain.reverse()) path.add(entry)
}
function completeRender() {
  if (needsRetry()) runtime.flushSync()
  if (replays.size || recovering) {
    // Let boundaries finish their first attempt before replaying it. Only
    // the final tree can deliver refs, effects and onCaughtError.
    runtime.flushSync()
    const pending = Array.from(replays)
    replays.clear()
    try {
      for (const [root, path] of pending) {
        root.replaying = true
        for (const item of path) if (!item.disposed) item.retry?.()
      }
      if (pending.length) runtime.flushSync()
    } finally {
      for (const [root] of pending) root.replaying = false
      recovering = false
    }
  }
  if (failedRoots.size) {
    for (const root of failedRoots) root.clearFailedTree?.()
    failedRoots.clear()
  }
}
let commitTime = 0
let timing = false
export function commit() {
  if (committing) return
  if (owner.hydrating && !owner.hydration?.interrupted) owner.hydration?.checkRemaining?.()
  if (owner.hydrating && owner.hydration?.interrupted) {
    // Hold effects until the suspended shell is ready. A replacement render
    // discards these queues without exposing uncommitted DOM through refs.
    const held = queues
    queues = emptyQueues()
    owner.pendingShell = () => {
      for (const phase of phases)
        for (const job of held[phase]) queues[phase].push(job)
    }
    return
  }
  if (unfinished) {
    const scopes = unfinished
    unfinished = undefined
    continueRender(scopes)
    return
  }
  if (storeReads) verifyStores()
  if (freshScopes) for (const scope of freshScopes) scope.provisional = false
  freshScopes = undefined
  committing = true
  try {
    completeRender()
    if (timing) {
      commitTime = performance.now()
      timing = false
    }
    beforeMutation()
    const writes = mutations
    mutations = rollbacks = undefined
    if (writes) runJobs(writes)
    let depth = 0
    while (queues.insertion.length || queues.layout.length || queues.profile.length) {
      if (++depth > 51) {
        queues.insertion.length = queues.layoutCleanup.length = queues.layout.length = queues.profile.length = 0
        throw Error('Maximum update depth exceeded. This could be an infinite loop.')
      }
      drain('insertion')
      drain('layoutCleanup')
      drain('layout')
      if (queues.profile.length) drain('profile')
    }
    if (queues.passiveCleanup.length || queues.passive.length) schedulePassive(flushPassive)
    else if (development) flushReplays()
  } finally {
    mutations = rollbacks = undefined
    pauses = resumes = undefined
    committing = false
  }
}
// Only collect a stack in the final permitted wave. This keeps bookkeeping
// off normal updates while retaining the caller for root error reporting.
export const maxWaves = 51
let observingUpdates = false
let updateSource: { owner: Scope; host?: string; caller: Error } | undefined
let attachingRef: Node | undefined
export function observeLastWave(run: Job) {
  const prior = observingUpdates
  observingUpdates = true
  try {
    run()
  } finally {
    observingUpdates = prior
  }
}
let passiveWave = 0
const passiveUpdates = development ? new WeakMap<Owner, { wave: number; count: number }>() : undefined
export function traceUpdate(owner: Scope) {
  if (committing && (development || owner.root[profileRoot])) {
    for (let s: Scope | undefined = owner; s; s = s.parent) if (s.profile) s.profile.nested = true
  }
  if (development && passiveUpdates) {
    if (!flushingPassive || !effectOwner) passiveUpdates.delete(owner.root)
    else {
      const previous = passiveUpdates.get(owner.root)
      if (previous?.wave !== passiveWave) {
        const count = previous?.wave === passiveWave - 1 ? previous.count + 1 : 1
        passiveUpdates.set(owner.root, { wave: passiveWave, count: count % maxWaves })
        if (count === maxWaves) withParent(effectOwner, () => console.error(
          "Maximum update depth exceeded. This can happen when a component calls setState inside useEffect, but useEffect either doesn't have a dependency array, or one of the dependencies changes on every render."
        ))
      }
    }
  }
  if (observingUpdates && !updateSource)
    updateSource = { owner, host: (attachingRef as Element | undefined)?.localName, caller: new Error() }
}
export function checkUpdateLimit(exceeded: boolean) {
  const source = updateSource
  updateSource = undefined
  if (!exceeded) return
  runtime.discardUpdates()
  const error = Error(
    'Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.'
  )
  if (source) {
    const { owner, host, caller } = source
    owner.root.clearFailedTree?.()
    const log = owner.root.onUncaughtError
    if (log) {
      // Retain the call site of the update, which may be inside a ref or
      // an effect and absent from the stack when the queue is drained.
      const frames = caller.stack?.split('\n').slice(3) ?? []
      const location = frames.map(line => line.match(/([^\s()]+:\d+:\d+)/)?.[1]).find(Boolean)
      let stack = componentStack(owner)
      if (location) stack = stack.replace('(<anonymous>)', '(' + location + ')')
      if (host) stack = '\n    at ' + host + stack
      reportError(() => log(error, { componentStack: stack }))
      return
    }
  }
  throw error
}
// Register replay only after a mount actually commits. Suspended and
// abandoned renders never add work here.
type Replay = { phase: 'ref' | 'layout' | 'passive'; stop: Job; start: Job }
let mountReplays: Replay[] | undefined
export function replayMount(phase: Replay['phase'], stop: Job, start: Job) {
  ;(mountReplays ??= []).push({ phase, stop, start })
}
function flushReplays() {
  const jobs = mountReplays
  if (!jobs) return
  mountReplays = undefined
  for (const action of ['stop', 'start'] as const)
    for (const phase of action === 'stop' ? ['layout', 'ref', 'passive'] : ['ref', 'layout', 'passive'])
      for (const job of jobs) if (job.phase === phase) job[action]()
}
let flushingPassive = false
export function flushPassive() {
  if (flushingPassive) return
  flushingPassive = true
  try {
    let depth = 0
    while (queues.passiveCleanup.length || queues.passive.length) {
      drain('passiveCleanup')
      if (development) passiveWave++
      if (++depth === maxWaves) {
        observeLastWave(() => drain('passive'))
        const exceeded = !!queues.passive.length
        if (exceeded) queues.passive.length = 0
        checkUpdateLimit(exceeded)
        return
      }
      drain('passive')
      if (development) flushReplays()
      if (queues.layout.length) commit()
    }
  } finally {
    flushingPassive = false
  }
}

let snapshots: Job[] = []
export function snapshot(job: Job) {
  snapshots.push(job)
}
export function beforeMutation() {
  if (scheduledRender() && !committing) return
  while (snapshots.length) snapshots.pop()!()
}

export function enter(s: Scope) {
  s.previous = current
  current = s
  if (development) setElementOwner(s)
  s.cursor = 0
}
export let effectOwner: Scope | undefined
export function finish(s: Scope) {
  s.timer?.stop()
  if (development && s.refreshing) s.refreshing = false
  if (s.completed) {
    const done = s.completed
    s.completed = undefined
    done()
  }
  if (s.finishHydration) {
    s.finishHydration()
    s.finishHydration = undefined
  }
  current = s.previous
  if (development) setElementOwner(current)
  s.previous = undefined
  if (s.handling) s.handling = false
  if (s.effects) {
    for (const [phase, job] of s.effects)
      enqueue(phase, () => {
        if (!s.disposed) {
          const previous = effectOwner
          if (development) effectOwner = s
          try {
            job()
          } catch (error) {
            handleError(s, error)
          } finally {
            if (development) effectOwner = previous
          }
        }
      })
    s.effects = undefined
  }
  if (s.enclosing) {
    queues = s.enclosing
    s.enclosing = undefined
  }
}
export function dispose(s: Scope) {
  s.disposed = true
  s.stopWaiting?.()
  if (s.disposers)
    for (const cleanup of s.disposers) {
      try {
        cleanup()
      } catch (error) {
        handleError(s, error)
      }
    }
  s.slots = s.disposers = undefined
}

// Host updates may fail independently. Finish the mutation pass before
// reporting them so the Wasm scheduler always leaves its render scope.
export function hostError(error: unknown, mounting = true) {
  if (current) handleError(current, error, true, true)
  else {
    if (development && mounting && !committing) owner.hostFailure = { cause: error }
    enqueue('layout', () => {
      throw error
    })
  }
}
// Component scopes omit host elements. Walk between their containers only
// when reporting errors, without allocating a scope for every DOM node.
function componentStack(source: Scope) {
  let stack = ''
  for (let s: Scope | undefined = source; s; s = s.parent) {
    stack += '\n    at ' + (s.name || 'Anonymous') + ' (<anonymous>)'
    const stop = s.parent?.container ?? s.root.container
    for (let el = s.container; el && el !== stop && el !== s.root.container; el = el.parentNode ?? undefined)
      if (el.nodeType === 1) stack += '\n    at ' + (el as Element).localName
  }
  return stack
}
// A broken logger must not re-enter the boundary that just handled the error.
export function reportError(log: Job) {
  try {
    log()
  } catch (error) {
    setTimeout(() => {
      throw error
    })
  }
}
export function reportGlobalError(error: unknown) {
  if (typeof window !== 'undefined' && window.ErrorEvent) {
    const event = new window.ErrorEvent('error', {
      cancelable: true,
      bubbles: true,
      error,
      message: String((error as Error)?.message ?? error),
    })
    if (!window.dispatchEvent(event)) return
  }
  reportError(() => console.error(error))
}
export function handleError(s: Scope, error: unknown, render = false, host = false) {
  if (s.root.hydration && (s.root.hydrating || (s.root.hydration.replacing && isThenable(error)))) {
    s.root.hydration.interrupted ??= { cause: error }
    if (s.retry && isThenable(error)) (s.root.hydration.retries ??= []).push(s.retry)
    return
  }
  for (let parent: Scope | undefined = s; parent; parent = parent.parent) {
    if ((host || parent !== s) && !parent.disposed) {
      if (isThenable(error) && parent.suspend) {
        interrupted = true
        return parent.suspend(error, s.retry)
      }
      if (!isThenable(error) && parent.capture && !parent.handling) {
        if (s.root.recovery) s.root.recovery.caught = true
        if (s.root.hydration) s.root.hydration.caught = parent
        const preview = render && !s.root.replaying && !s.root.hydration
        if (preview) retryRender(s)
        if (render && !s.root.hydration) recovering = true
        return parent.capture(error, componentStack(s), render, preview)
      }
    }
  }
  if (isThenable(error) && s.retry) {
    if (s.root.recovery) s.root.recovery.waiting = error
    if (s.waiting !== error) {
      s.stopWaiting?.()
      s.waiting = error
      const group = s.root.action
      const release = group && !group.finished ? group.hold() : undefined
      const stop = (s.stopWaiting = () => {
        s.waiting = s.stopWaiting = undefined
        if (release) queueMicrotask(release)
      })
      const resume = () => {
        if (s.stopWaiting !== stop) return
        if (group?.navigation)
          scheduleWork(() => {
            if (s.stopWaiting !== stop) return
            s.retry?.()
            stop()
            flushUpdates()
          })
        else {
          s.retry?.()
          stop()
        }
      }
      if (group?.navigation)
        scheduleWork(() => {
          if (s.stopWaiting === stop) {
            s.retry?.()
            flushUpdates()
          }
        })
      error.then(resume, resume)
      if (!release && !s.root.hydratable) s.retry()
    }
    return
  }
  if (s.root.transitioning) {
    s.root.transitionError ??= { cause: error }
    return
  }
  if (render && !s.root.hydration) {
    if (!s.root.replaying) return retryRender(s)
    failedRoots.add(s.root)
  }
  const stack = componentStack(s)
  enqueue('layout', () => {
    if (development && acting && (globalThis as any).IS_REACT_ACT_ENVIRONMENT) {
      actErrors.push(error)
      return
    }
    if (s.root.onUncaughtError) reportError(() => s.root.onUncaughtError!(error, { componentStack: stack }))
    else {
      if (acting) {
        actErrors.push(error)
        return
      }
      reportGlobalError(error)
      if (development) console.warn('%s\n\n%s\n', 'An error occurred in the <' + (s.name || 'Anonymous') + '> component.',
        'Consider adding an error boundary to your tree to customize error handling behavior.\nVisit https://react.dev/link/error-boundaries to learn more about error boundaries.')
    }
  })
}

// A state update from the rendering function must restart that function
// without mounting its intermediate output. The server reuses the same slots.
let warnedContext: WeakSet<Function> | undefined
export function renderFunction(component: Function, props: VNode['props'], s: Scope): any {
  if (development) {
    const type = component as any
    if (type.getDerivedStateFromProps)
      classWarning(component, s.name + ': Function components do not support getDerivedStateFromProps.')
    if (type.childContextTypes)
      classWarning(component, 'childContextTypes cannot be defined on a function component.\n  ' + s.name + '.childContextTypes = ...')
    if (type.contextTypes) warnLegacy(component, s.name || 'Component', 'contextTypes', false, !!s.root.server)
  }
  if (development && component.prototype?.render)
    classWarning(component, 'The <' + s.name + " /> component appears to have a render method, but doesn't extend React.Component. This is likely to cause errors. Change " + s.name + ' to extend React.Component instead.')
  if (development && (component as any).contextType && !s.root.server && !warnedContext?.has(component)) {
    ;(warnedContext ??= new WeakSet()).add(component)
    console.error(s.name + ': Function components do not support contextType.\n    at ' + s.name)
  }
  let result = development ? renderWithHooks(s, component, props) : component(props)
  let attempts = 0
  let repeat = development && s.strict && !s.root.server
  while (s.rerender || repeat) {
    const replay = repeat && !s.rerender
    if (!s.rerender) repeat = false
    s.rerender = false
    if (++attempts > 25)
      throw Error('Too many re-renders. React limits the number of renders to prevent an infinite loop.')
    s.cursor = 0
    if (s.root.server) s.promiseIndex = 0
    s.repeating = true
    if (!s.root.server) runtime.rewindHooks()
    try {
      result = development && replay ? strictReplay(() => renderWithHooks(s, component, props))
        : development ? renderWithHooks(s, component, props) : component(props)
    } finally {
      s.repeating = false
    }
  }
  return result
}

// Charge a scope only for its own work, including its host nodes. The
// previous cost stays in the base estimate when memo skips this scope.
// Each render slice finishes before yielding, so idle time is excluded.
function measureScope(s: Scope) {
  if (!s.timer) {
    let last = 0
    function adjust(actual: number, base: number) {
      for (let parent: Scope | undefined = s; parent; parent = parent.parent) {
        if (!parent.profile) continue
        parent.profile.actual += actual
        parent.profile.base += base
      }
    }
    ;(s.disposers ??= []).push(() => adjust(0, -last))
    s.timer = {
      children: 0,
      start: measureScope,
      stop() {
        if (this.started === undefined) return
        const elapsed = performance.now() - this.started
        this.started = undefined
        const parent = s.previous?.timer
        if (parent?.started !== undefined) parent.children += elapsed
        const cost = Math.max(0, elapsed - this.children)
        const previous = last
        adjust(cost, cost - previous)
        last = cost
        if (scheduledRender()) onInterrupt(() => {
          adjust(-cost, previous - cost)
          last = previous
        })
      },
    }
  }
  s.timer.children = 0
  s.timer.started = performance.now()
}
export function beginProfile(owner: Scope) {
  const profile = owner.profile!
  if (owner === current && owner.timer?.started === undefined) measureScope(owner)
  if (profile.started !== undefined) return
  timing = true
  const started = profile.started = performance.now()
  const nested = profile.nested
  profile.nested = false
  if (scheduledRender()) {
    onYield(() => { timing = false }, () => { timing = true })
    onInterrupt(() => {
      profile.started = undefined
      profile.nested = nested
    })
  }
  // A state update can skip the Profiler itself. In that case the first
  // updating descendant registers the callback before its own layout effects.
  afterRender(owner === current ? 'layout' : 'profile', () => {
    profile.started = undefined
    const actual = profile.actual
    profile.actual = 0
    if (owner.disposed || typeof profile.onRender !== 'function') return
    const phase = !profile.mounted ? 'mount' : nested ? 'nested-update' : 'update'
    profile.mounted = true
    profile.onRender(profile.id, phase, Math.max(0, actual), Math.max(0, profile.base), started, commitTime)
  })
}
export function resolveType(type: any) {
  if (typeof type !== 'symbol') return renderer(type)
  if (type === builtins.ActivityType) return Activity
  if (type === builtins.ProfilerType) return Profiler
  if (type === builtins.StrictModeType) return StrictMode
  if (type === builtins.SuspenseType) return Suspense
  if (type === builtins.ViewTransitionType) return ViewTransition
  return type
}
export function renderComponent(v: Positioned, s: Scope) {
  enter(s)
  if (s.name === undefined && scheduledRender() && !s.provisional) {
    s.provisional = true
    ;(freshScopes ??= []).push(s)
  }
  if (s.root.transitionError || s.visibility?.blocked) return undefined
  if (s.previous && s.deferUntilSettled?.()) return undefined
  if (!retryingStores && shouldYield() && s.retry && !s.root.hydrating) {
    ;(unfinished ??= []).push(s)
    if (!s.reserved) {
      // The parent finishes walking its children before this scope resumes.
      // Reserve the child's place so effects still run before the parent's
      // lifecycle callbacks, even across several scheduler slices.
      const reserved = s.reserved = emptyQueues()
      for (const phase of phases) enqueue(phase, () => runJobs(reserved[phase]))
      onInterrupt(() => { s.reserved = undefined })
    }
    return undefined
  }
  if (s.reserved) {
    s.enclosing = queues
    queues = s.reserved
    s.reserved = undefined
  }
  const profile = development ? beginProfile : s.root[profileRoot]
  if (profile) s.parent?.timer?.start(s)
  if (profile && !s.previous && !s.root.server) {
    // A descendant state update can skip the Profiler component itself.
    for (let parent = s.parent; parent; parent = parent.parent)
      if (parent.profile) profile(parent)
  }
  if (s.root.replaying && s.rewind && !s.failedRender) {
    const rewind = s.rewind
    s.rewind = undefined
    rewind()
  }
  if (recovering) {
    for (let p = s.parent; p; p = p.parent) if (p.failedRender) return undefined
  }
  if (s.root.hydrating) {
    if (s.root.hydration?.interrupted) {
      if (s.retry) (s.root.hydration.retries ??= []).push(s.retry)
      return undefined
    }
    s.path = v[treePath]
    if (development) s.debugProps = v.props
  }
  if (development) s.debugOwner = (v as any)._owner
  const component = resolveType(v.type)
  try {
    s.name = typeof v.type === 'symbol' ? builtins.builtinName(v.type) : component.displayName || component.name
  } catch (error) {
    s.name = 'Anonymous'
    if (!s.root.replaying)
      enqueue('layout', () => {
        throw error
      })
  }
  try {
    // Retrying an async component must read its in-flight result. Calling the
    // component again would create another promise and suspend indefinitely.
    let result =
      s.asyncResult?.vnode === v
        ? s.asyncResult.promise
        : component === Fragment
          ? renderFragment(v.props)
          : component.prototype?.isReactComponent
            ? renderClass(component, v.props)
            : component.$$typeof === Symbol.for('react.context')
              ? renderProvider(component, v.props as any)
              : component.$$typeof === Symbol.for('react.consumer')
                ? v.props.children(useContext(component._context))
                : renderFunction(component, v.props, s)
    if (s.preview) {
      s.preview = false
      // Exercise the fallback (including its descendants) without replacing
      // the mounted subtree. An error here belongs to the outer boundary.
      const doc = s.container?.ownerDocument ?? (s.container as Document)
      runtime.createRoot(doc.createDocumentFragment()).preview(result)
      return undefined
    }
    if (isThenable(result)) {
      s.asyncResult = { vnode: v, promise: result }
      result = readPromise(result)
    }
    if (s.asyncResult) s.asyncResult = undefined
    s.stopWaiting?.()
    if (development && typeof result?.next === 'function' && component.constructor?.name !== 'GeneratorFunction')
      warnIterator(s.name || 'Anonymous')
    if (development && typeof result === 'function') warnFunctionChild(result, s.name || 'Component')
    if (development && Array.isArray(result)) validateKeys(result, s.name || 'Root', true)
    if (result?.type === Fragment && Array.isArray(result.props.children)) {
      const items = result.props.children
      if (items.some(isThenable))
        result = {
          ...result,
          props: {
            ...result.props,
            children: items.map((item: any) => (isThenable(item) ? readPromise(item) : item)),
          },
        }
    }
    if (s.root.transitioning && s.root.suspendedTransition && !s.handling) return undefined
    if (result == null || (Array.isArray(result) && !result.length)) return false
    if (s.root.replaying && !s.handling) return replayChildren(result)
    return s.root.hydrating ? position(result, descendant(s.path ?? '', !!s.idCount)) : result
  } catch (error) {
    s.rerender = false
    s.effects = undefined
    s.preview = false
    handleError(s, error, true)
    return undefined
  }
}

// A previously returned element can be identical to one in the abandoned
// attempt. Revisit those host children, including completion checks.
export function replayChildren(value: any): any {
  if (Array.isArray(value)) return value.map(replayChildren)
  if (!value?.props) return value
  if (typeof value.type === 'string' || value.type === Fragment)
    return { ...value, props: { ...value.props, children: replayChildren(value.props.children) } }
  return { ...value }
}

export type Ref<T> = { current: T | null } | ((node: T | null) => void | Job) | null
export function attach<T>(ref: Ref<T>, target: T): Job {
  if (typeof ref === 'function') {
    const cleanup = ref(target)
    return typeof cleanup === 'function'
      ? cleanup
      : () => {
          ref(null)
        }
  }
  if (development && ref && !Object.hasOwn(ref, 'current')) {
    const name = (target as any)?.localName || (target as any)?.constructor?.name || 'Component'
    console.error('Unexpected ref object provided for ' + name + '. Use either a ref-setter function or React.createRef().\n    at ' + name)
  }
  if (ref) ref.current = target
  return () => {
    if (ref?.current === target) ref.current = null
  }
}
type RefRecord = { clear?: Job; owner?: Scope; unobserve?: Job }
const refs = new WeakMap<Node, RefRecord>()
function updateRef(record: RefRecord, node: Node, ref?: Ref<any>) {
  const previous = attachingRef
  attachingRef = node
  try {
    if (ref) record.clear = attach(ref, node)
    else if (record.clear) {
      const clear = record.clear
      record.clear = undefined
      clear()
    }
  } catch (error) {
    if (record.owner) handleError(record.owner, error, false, true)
    else throw error
  } finally {
    attachingRef = previous
  }
}
export function setRef(node: Node, ref?: Ref<any>) {
  const old = refs.get(node)
  const pending = scheduledRender() && !committing
  if (pending) onInterrupt(() => {
    refs.get(node)?.unobserve?.()
    if (old) refs.set(node, old)
    else refs.delete(node)
  })
  if (old) {
    refs.delete(node)
    if (pending && old.unobserve) stageMutation(old.unobserve)
    else old.unobserve?.()
    if (old.clear) enqueue('insertion', () => updateRef(old, node))
  }
  if (ref == null) return
  if (typeof ref !== 'function' && typeof ref !== 'object')
    throw Error('Expected ref to be a function, an object returned by React.createRef(), or undefined/null.')
  const record: RefRecord = { owner: current }
  refs.set(node, record)
  const visibility = current?.visibility
  const mount = () => {
    if (refs.get(node) !== record || record.clear || hidden(visibility)) return
    updateRef(record, node, ref)
  }
  if (visibility)
    record.unobserve = observe(visibility, () => {
      if (hidden(visibility)) updateRef(record, node)
      else enqueue('layout', mount)
    })
  enqueue('layout', () => {
    mount()
    if (development && record.owner?.replayMount && record.clear)
      replayMount('ref', () => updateRef(record, node), mount)
  })
}
