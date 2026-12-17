import {
  enqueue,
  replayChildren,
  retryBeforeCommit,
  scope,
  slot,
  type Scope,
  type Owner,
} from './lifecycle.js'
import { flushUpdates, runtime } from './runtime.js'
import { jsx, type Child, type VNode } from './jsx-runtime.js'
import { Activity, hidden, setVisibility, type Visibility } from './visibility.js'
import { scheduleWork } from './scheduler.js'

type Waiting = { release?: () => void }
type Boundary = {
  owner: Scope
  primary?: Scope
  fallback?: Scope
  children: Child
  fallbackContent?: Child
  pending: Map<PromiseLike<unknown>, Waiting>
  styled?: boolean
  current?: VNode
  retained?: VNode
  previousVisibility?: Visibility
  key: number
  showing: boolean
  committed: boolean
  warm: boolean
  rendering: boolean
  retry: boolean
  peer?: boolean
  deferred: boolean
  timer?: ReturnType<typeof setTimeout>
  reveal?: boolean
  restoreDocument?: () => void
}
interface Props {
  boundary: Boundary
  children?: Child
}
const roots = new WeakMap<Owner, Set<Boundary>>()
let lastFallback = -Infinity
const throttle = 300

function clearPending(state: Boundary) {
  for (const waiting of state.pending.values()) waiting.release?.()
  state.pending.clear()
}

function retry(state: Boundary, wake: Waiting) {
  const { root } = state.owner
  const resume = root.suspendedTransition && root.resumeTransition
  if (resume) root.revision = (root.revision ?? 0) + 1
  scheduleWork(() => {
    try {
      if (state.owner.disposed) return
      if (resume) {
        if (root.suspendedTransition) {
          state.retry = true
          resume()
        }
        return
      }
      // A retry can reveal multiple siblings. Hidden nested boundaries
      // are visited by their outermost pending ancestor.
      for (const next of roots.get(root) ?? []) {
        if (hidden(next.owner.visibility)) continue
        next.retry = true
        next.peer = next !== state
        next.owner.retry?.()
      }
      flushUpdates()
    } finally {
      wake.release?.()
    }
  })
}

function Primary({ boundary: state, children }: Props) {
  const s = (state.primary = scope())
  const warm = state.warm
  const force = warm || state.retry
  state.rendering = true
  const content = Activity({ mode: state.showing ? 'hidden' : 'visible', children })
  const visibility = s.visibility!
  visibility.replaying = force
  s.completed = () => {
    state.rendering = false
    state.warm = false
    visibility.blocked = false
    visibility.replaying = false
  }
  s.suspend = promise => {
    if (state.pending.has(promise)) return
    const action = s.root.action
    const keep = state.committed && action && !action.finished
    const wake: Waiting = { release: keep ? action.hold() : undefined }
    state.pending.set(promise, wake)
    state.deferred = !!keep
    if (keep && s.root.transitioning) s.root.suspendedTransition = true
    if (!warm && !keep && state.rendering) visibility.blocked = true
    if (!state.rendering) state.fallback?.retry?.()
    const resolve = () => {
      if (state.pending.get(promise) !== wake) return
      state.pending.delete(promise)
      retry(state, wake)
    }
    promise.then(resolve, resolve)
  }
  // A full document has only one live set of singletons. Retry it when
  // ready instead of rendering a hidden duplicate over the fallback.
  if (warm && !state.committed && s.container?.nodeType === 9) return null
  return force ? replayChildren(content) : content
}

function Fallback({ boundary: state, children }: Props) {
  const s = (state.fallback = scope())
  const pending = state.styled || state.pending.size > 0
  const waiting = roots.get(s.root)!
  const retrying = state.retry
  state.retry = false
  if (pending) {
    waiting.add(state)
    if (state.deferred) {
      if (state.retained) setVisibility(state.primary!.visibility!, true)
      // Render the proposed fallback, keeping the previous view interactive
      // until the action can commit successfully.
      const doc = s.container?.ownerDocument ?? (s.container as Document)
      if (s.container !== doc) runtime.createRoot(doc.createDocumentFragment()).preview(children)
      return null
    }
    if (s.container?.nodeType === 9 && state.committed && !state.showing) {
      const doc = s.container as Document
      const snapshots = [doc.documentElement, doc.head, doc.body].map(node => ({
        node,
        attrs: Array.from(node.attributes, a => [a.name, a.value] as const),
      }))
      state.restoreDocument = () => {
        for (const { node, attrs } of snapshots) {
          for (const attr of Array.from(node.attributes)) node.removeAttribute(attr.name)
          for (const [name, value] of attrs) node.setAttribute(name, value)
        }
      }
    }
    const ancestorHidden = hidden(s.visibility)
    s.completed = () => {
      if (!state.showing && !ancestorHidden) lastFallback = performance.now()
      state.showing = true
      setVisibility(state.primary!.visibility!, true)
      if (state.previousVisibility) setVisibility(state.previousVisibility, true)
      if (!state.styled && !ancestorHidden && !state.warm && (!retrying || state.peer)) {
        state.warm = true
        state.primary!.retry?.()
      }
    }
    state.fallbackContent = retrying && ancestorHidden ? replayChildren(children) : children
    return state.fallbackContent
  }
  if (state.showing && retrying && !state.reveal) {
    const delay = throttle - (performance.now() - lastFallback)
    if (delay > 0) {
      state.timer = setTimeout(() => {
        if (s.disposed) return
        state.timer = undefined
        state.reveal = true
        s.retry?.()
        flushUpdates()
      }, delay)
      return state.fallbackContent
    }
  }
  state.reveal = false
  state.fallbackContent = undefined
  waiting.delete(state)
  if (state.showing) {
    setVisibility(state.primary!.visibility!, false)
    if (state.restoreDocument) {
      enqueue('insertion', state.restoreDocument)
      state.restoreDocument = undefined
    }
    if (Array.from(waiting).some(next => !hidden(next.owner.visibility))) lastFallback = performance.now()
  }
  if (state.retained) {
    state.retained = undefined
    state.previousVisibility = undefined
    retryBeforeCommit(state.owner)
  }
  state.showing = false
  state.deferred = false
  state.committed = true
  return null
}

export function renderBoundary(owner: Scope, children: Child, fallback: Child, styled = false) {
  const state = slot<Boundary>(() => {
    if (!roots.has(owner.root)) roots.set(owner.root, new Set())
    const entry: Boundary = {
      owner,
      key: 0,
      children,
      pending: new Map(),
      showing: false,
      committed: false,
      warm: false,
      rendering: false,
      retry: false,
      deferred: false,
    }
    ;(owner.disposers ??= []).push(() => {
      clearTimeout(entry.timer)
      clearPending(entry)
      roots.get(owner.root)?.delete(entry)
    })
    return entry
  })
  state.styled = styled
  if (owner.visibility?.replaying) state.retry = true
  if (!state.retained && state.committed && !state.showing && state.children != null) {
    // When the next element cannot reconcile with the existing one, keep
    // the committed branch mounted until the new branch can replace it.
    const prev = state.children as VNode,
      next = children as VNode
    if (prev?.type !== next?.type || prev?.key !== next?.key) {
      state.retained = state.current
      state.previousVisibility = state.primary?.visibility
      state.key ^= 1
    }
  }
  if (state.retry || children !== state.children) {
    clearTimeout(state.timer)
    clearPending(state)
    state.children = children
  }
  if (!state.current || state.current.props.children !== children || state.retry || state.showing)
    state.current = jsx(Primary, { boundary: state, children }, state.key)
  // Give the replacement primary its own fallback while retaining the old tree.
  const placeholder = jsx(Fallback, { boundary: state, children: fallback }, 'fallback' + state.key)
  return state.retained ? [state.retained, state.current, placeholder] : [state.current, placeholder]
}
