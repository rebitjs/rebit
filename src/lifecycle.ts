import { flushUpdates, runtime } from './runtime.js'
import {
  throwCollected,
  runJobs,
  shouldYield,
  scheduleWork,
  schedulePassive,
  scheduleContinuation,
  scheduledRender,
} from './scheduler.js'
import { currentPortal } from './events.js'
import { renderFragment, type FragmentInstance } from './fragment.js'
import { useContext, renderProvider } from './hooks.js'
import { renderClass } from './components.js'
import type { View } from './transitions.js'
import { isThenable, readPromise } from './resources.js'
import { Fragment, type VNode } from './jsx-runtime.js'
import { descendant, position, treePath, type Positioned } from './tree-id.js'
import { hidden, observe, type Visibility } from './visibility.js'
export { isThenable }

type Job = () => void
export type Phase = 'insertion' | 'layout' | 'passive'
export interface RootOptions {
  identifierPrefix?: string
  onUncaughtError?: (error: unknown, info: { componentStack: string }) => void
  onCaughtError?: (error: unknown, info: { componentStack: string; errorBoundary: unknown }) => void
  onRecoverableError?: (error: unknown, info: { componentStack: string }) => void
}
export interface Owner extends RootOptions {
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
  transitionError?: { cause: unknown }
  transitioning?: boolean
  hydration?: {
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
  cache?: Map<Function, Map<unknown, any>>
  controller?: AbortController
}
export class Scope {
  constructor(
    readonly container?: Node,
    readonly retry?: (abandon?: boolean) => void,
    readonly lookup?: (start?: boolean) => Node | undefined
  ) {
    this.view = current?.view
    this.visibility = current?.visibility
    this.fragment = current?.fragment
  }
  portal = currentPortal()
  parent = current
  root: Owner = getOwner()
  // Cold fields stay absent on components that never need them.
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
  previous?: Scope
  cursor = 0
  slots?: unknown[]
  declare effects?: [Phase, Job][]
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
  }
}
// A suspended server task resumes under the providers at its original
// position, even if a different request rendered in between.
export function withParent<T>(parent: Scope | undefined, fn: () => T) {
  const previous = current
  current = parent
  try {
    return fn()
  } finally {
    current = previous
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

const emptyQueues = (): Record<Phase, Job[]> => ({ insertion: [], layout: [], passive: [] })
let queues = emptyQueues()
// Paused work owns its effects. A scheduled continuation restores them only
// if it still belongs to the current render of this root.
let unfinished: Scope[] | undefined
let freshScopes: Scope[] | undefined
function continueRender(scopes: Scope[]) {
  const root = scopes[0].root
  const revision = root.revision
  const mounted = freshScopes
  freshScopes = undefined
  const cancel = (root.interrupt = (changed?: Scope) => {
    root.interrupt = undefined
    if (mounted) for (const scope of mounted) scope.retry?.(true)
    // An urgent update gets a fresh subtree. Rebase the interrupted state
    // update on that commit so that it cannot overwrite newer writes.
    if (changed)
      scheduleWork(() => {
        if (changed.disposed || revision !== root.revision) return
        changed.retry?.()
        flushUpdates()
      })
  })
  const effects = queues
  queues = emptyQueues()
  scheduleContinuation(() => {
    if (revision !== root.revision || root.interrupt !== cancel) return
    root.interrupt = undefined
    freshScopes = mounted
    for (const phase of ['insertion', 'layout', 'passive'] as const) {
      for (const job of effects[phase]) queues[phase].push(job)
    }
    for (const s of scopes) if (!s.disposed) s.retry?.()
    flushUpdates()
  })
}
export function enqueue(phase: Phase, job: Job) {
  queues[phase].push(job)
}
export function afterRender(phase: Phase, job: Job) {
  const s = scope()
  if (!s.root.server) (s.effects ??= []).push([phase, job])
}
function drain(phase: Phase) {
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
let acting = 0
const actErrors: unknown[] = []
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
export function commit() {
  if (committing) return
  if (owner.hydrating && owner.hydration?.interrupted) {
    // Hold effects until the suspended shell is ready. A replacement render
    // discards these queues without exposing uncommitted DOM through refs.
    const held = queues
    queues = emptyQueues()
    owner.pendingShell = () => {
      for (const phase of ['insertion', 'layout', 'passive'] as const)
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
  freshScopes = undefined
  committing = true
  try {
    completeRender()
    beforeMutation()
    let depth = 0
    while (queues.insertion.length || queues.layout.length) {
      if (++depth > 51) {
        queues.insertion.length = queues.layout.length = 0
        throw Error('Maximum update depth exceeded. This could be an infinite loop.')
      }
      drain('insertion')
      drain('layout')
    }
    if (queues.passive.length) schedulePassive(flushPassive)
  } finally {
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
export function traceUpdate(owner: Scope) {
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
let flushingPassive = false
export function flushPassive() {
  if (flushingPassive) return
  flushingPassive = true
  try {
    let depth = 0
    while (queues.passive.length) {
      if (++depth === maxWaves) {
        observeLastWave(() => drain('passive'))
        const exceeded = !!queues.passive.length
        if (exceeded) queues.passive.length = 0
        checkUpdateLimit(exceeded)
        return
      }
      drain('passive')
      if (queues.layout.length) commit()
    }
  } finally {
    flushingPassive = false
  }
}

const snapshots: Job[] = []
export function snapshot(job: Job) {
  snapshots.push(job)
}
export function beforeMutation() {
  while (snapshots.length) snapshots.pop()!()
}

export function enter(s: Scope) {
  s.previous = current
  current = s
  s.cursor = 0
}
export function finish(s: Scope) {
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
  s.previous = undefined
  if (s.handling) s.handling = false
  if (s.effects) {
    for (const [phase, job] of s.effects)
      enqueue(phase, () => {
        if (!s.disposed) {
          try {
            job()
          } catch (error) {
            handleError(s, error)
          }
        }
      })
    s.effects = undefined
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
export function hostError(error: unknown) {
  if (current) handleError(current, error, true, true)
  else
    enqueue('layout', () => {
      throw error
    })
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
    if (s.root.onUncaughtError) reportError(() => s.root.onUncaughtError!(error, { componentStack: stack }))
    else {
      if (acting) {
        actErrors.push(error)
        return
      }
      reportGlobalError(error)
    }
  })
}

// A state update from the rendering function must restart that function
// without mounting its intermediate output. The server reuses the same slots.
export function renderFunction(component: Function, props: VNode['props'], s: Scope): any {
  let result = component(props)
  let attempts = 0
  while (s.rerender) {
    s.rerender = false
    if (++attempts > 25)
      throw Error('Too many re-renders. React limits the number of renders to prevent an infinite loop.')
    s.cursor = 0
    s.repeating = true
    if (!s.root.server) runtime.rewindHooks()
    try {
      result = component(props)
    } finally {
      s.repeating = false
    }
  }
  return result
}

// Keep the owner active while MoonBit reconciles descendants. A queued
// update restores the same ancestry even when no parent is rendering.
export function renderComponent(v: Positioned, s: Scope) {
  enter(s)
  if (s.name === undefined && scheduledRender()) (freshScopes ??= []).push(s)
  if (s.root.transitionError || s.visibility?.blocked) return undefined
  if (s.previous && s.deferUntilSettled?.()) return undefined
  if (shouldYield() && s.retry && !s.root.hydrating) {
    ;(unfinished ??= []).push(s)
    return undefined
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
  }
  const component = v.type as any
  try {
    s.name = component.displayName || component.name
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
  if (old) {
    refs.delete(node)
    old.unobserve?.()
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
  enqueue('layout', mount)
}
