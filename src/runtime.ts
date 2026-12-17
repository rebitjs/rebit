import { updateHostProps } from './nesting.js'
import { development, warnIterator, warnFunctionChild, withStack } from './development.js'
import {isHeadNode, isSingleton, updateHead,releaseHead} from './client-head.js'
import { trackScheduling, scheduledRender, scheduleWork, flushPendingRoots, isSyncBatch } from './scheduler.js'
import { assignAction, activeAction, type ActionGroup } from './actions.js'
import { withPortal, releasePortal, portalAnchor } from './events.js'
import { observeFragment, releaseFragment } from './fragment.js'
import { isMarker, marker, nextSibling, remove, revealNode, virtualize } from './markers.js'
import { wasm } from './wasm.js'
import { attachView, detachView, deferRender } from './transitions.js'
import { observeHost, refreshHost, releaseHost } from './visibility.js'
import { invalidChild, iteratorFor, asArray } from './children.js'
import { resolveType, getOwner, isCommitted, onInterrupt, stageMutation, warnOutsideAct, committing, maxWaves, observeLastWave, traceUpdate, checkUpdateLimit, Scope, current, beforeMutation, handleError, hostError, finish, dispose, renderComponent, commit, flushPassive } from './lifecycle.js'
import { updateBinding } from './fields.js'
import { finishElement, releaseElement, setProp } from './props.js'
import { element, insert, clear, textNode, isHydrating } from './hydrate.js'
export { setProp } from './props.js'
import { Fragment, validateKeys, type Props, type VNode } from './jsx-runtime.js'

export const compare = Symbol('rebit.memo')
export const textProp = Symbol('rebit.textProp')
// Only keyed() produces materialized lists. Never speculate about arbitrary
// arrays with index getters, or skip a component with pending state.
export const keyedLists = new WeakMap<VNode[], VNode[]>()

// Starting at the first mismatch, verify a single exchange. Both the
// immutable records and the committed descriptors can use this check.
export function exchangeIndex<T>(prev: readonly T[], next: readonly T[], start: number) {
  let other = -1
  for (let i=start+1; i<prev.length; i++) {
    if (prev[i] === next[i]) continue
    if (other >= 0 || prev[start] !== next[i] || prev[i] !== next[start]) return -1
    other = i
  }
  return other
}

export function shallowEqual(a: Props, b: Props): boolean {
  if (a === b) return true
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys)
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false
  return true
}

class Computed {
  #read: () => unknown
  constructor(read: () => unknown) { this.#read = read }
  get value() { return this.#read() }
}
class Signal extends Computed {
  #write: (value: unknown) => void
  constructor(read: () => unknown, write: (value: unknown) => void) {
    super(read)
    this.#write = write
  }
  get value() { return super.value }
  set value(value: unknown) { this.#write(value) }
}
// The first pending cell notifies MoonBit. It controls when the batch
// commits, while the actual writes stay on the DOM side of the boundary.
const pendingCells: Cell[] = []

// A cell can write its first text/class binding without allocating a Watch.
// The first tracked read (including a second DOM binding) promotes it to a
// regular MoonBit source. The raw value also supports untracked event reads.
export class Cell {
  #raw: unknown
  #source?: Signal
  #node: Node | null = null
  #root: Node | null = null
  #slot = -1
  #target: 'className' | 'container' | 'text' = 'text'
  #queued = false
  constructor(value: unknown) { this.#raw = value }
  get value(): unknown {
    if (this.#source) return this.#source.value
    if (!runtime.isTracking()) return this.#raw
    const source: Signal = runtime.signal(this.#raw)
    this.#source = source
    return source.value
  }
  set value(value: unknown) {
    if (Object.is(value, this.#raw)) return
    this.#raw = value
    if (this.#node && !this.#queued) {
      this.#queued = true
      if (pendingCells.push(this) === 1) runtime.queueCells()
    }
    if (this.#source) this.#source.value = value
  }
  attach(root: Node, slot: number, node: Node, name: string, container = false) {
    if (this.#node || (name !== '' && name !== 'className')) return false
    this.#node = node
    this.#root = root
    this.#slot = slot
    this.#target = container ? 'container' : name || 'text'
    if (container) node.textContent = text(this.#raw)
    else this.render()
    return true
  }
  detach(root: Node, slot: number) {
    if (this.#root === root && this.#slot === slot) this.#root = this.#node = null
  }
  static flush() {
    // A write during a commit may enqueue another cell or this same cell.
    // Read the live length and release every pending flag even on failure.
    let i = 0
    try {
      while (i < pendingCells.length) {
        const cell = pendingCells[i++]
        cell.#queued = false
        if (cell.#node) cell.render()
      }
    } finally {
      while (i < pendingCells.length) pendingCells[i++].#queued = false
      pendingCells.length = 0
    }
  }
  private render() {
    const node = this.#node!, value = this.#raw
    if (this.#target === 'className') {
      if (typeof value === 'string') (node as HTMLElement).className = value
      else setProp(node as HTMLElement, 'className', value, undefined)
      return
    }
    const content = text(value)
    // Resolve a nested text node once, on its first non-empty update.
    if (this.#target === 'container') {
      const child = node.firstChild
      if (!child) {
        node.textContent = content
        return
      }
      this.#node = child
      this.#target = 'text'
    }
    ;(this.#node as Text).data = content
  }
}
export const isSignal = (v: any) => v instanceof Computed || v instanceof Cell
export const text = (v: unknown) => v == null || typeof v === 'boolean' ? '' : String(v)
const empty: Props = {}
// Setting innerHTML detaches every old child. Let reconciliation dispose
// their refs and listeners first so this isn't mistaken for a foreign edit.
const mountedHosts = new WeakSet<Element>()
const pendingHTML = new WeakSet<HTMLElement>()
function writeProp(el: HTMLElement, name: string, value: any, previous: any) {
  if (scheduledRender() && !committing && isCommitted(el) && !isHydrating(el) && name !== 'ref')
    stageMutation(() => setProp(el, name, value, previous))
  else setProp(el, name, value, previous)
}
function writeText(node: Text, value: unknown) {
  beforeMutation()
  node.data = text(value)
  if (!node.parentNode) revealNode(node)
  refreshHost(node)
}
function diffProps(el: HTMLElement, old: Props = empty, next: Props,
  bind: (name: string, value: any, prev: any) => void) {
  if (development && old !== empty) updateHostProps(el, next)
  for (const name in old) {
    if (name === 'children' || Object.hasOwn(next, name)) continue
    if (isSignal(old[name])) bind(name, undefined, old[name])
    else writeProp(el, name, undefined, old[name])
  }
  // Function actions take over these attributes on the server. Restore the
  // explicit props when switching to a URL, even if their values are equal.
  const restore = typeof old.action === 'function' && typeof next.action !== 'function'
    ? /^(encType|method|target)$/
    : typeof old.formAction === 'function' && typeof next.formAction !== 'function'
      ? /^(name|formEncType|formMethod|formTarget)$/ : undefined
  for (const name in next) {
    if (name === 'children' || (Object.is(old[name], next[name]) && !current?.root.replaying && !restore?.test(name))) continue
    if (name==='dangerouslySetInnerHTML' && old.children!=null && next[name]!=null) {
      pendingHTML.add(el)
      if (scheduledRender() && !committing) onInterrupt(() => { pendingHTML.delete(el) })
      continue
    }
    if (isSignal(next[name]) || isSignal(old[name])) bind(name, next[name], old[name])
    else {
      try { writeProp(el, name, next[name], old[name]) }
      catch (error) {
        if (!development && old===empty && !current) throw error
        hostError(error, old === empty)
      }
    }
  }
}

// All objects cross as externref. MoonBit supplies host-callable closures for
// per-instance operations, so no integer handle registry keeps roots alive.
type TemplateView = { type: any, key: string, props: unknown[] }
function keyBefore(left: string, right: string) {
  return left.length === right.length ? left < right : left.length < right.length
}

type Register = (v: unknown, key: string, root: Node) => void
function expandLeaves(roots: Node[], values: TemplateView[], register: Register) {
  for (let i=0; i<roots.length; i++) register(values[i],values[i].key,roots[i])
}

function releaseTemplate(root: Node, v: { props: unknown[] }) {
  for (let i=0; i<v.props.length; i++) {
    const value = v.props[i]
    if (value instanceof Cell) value.detach(root, i)
  }
}

// Host lists omit empty text. Component ranges retain their own anchor
// for independently scheduled renders that toggle between empty and visible.
function hostChildren(value:any):any {
  if (!Array.isArray(value)) return value==='' || typeof value==='boolean' ? undefined : value
  if (keyedLists.has(value)) return value
  // Snapshot each entry once, including getter-backed arrays. Keep dynamic
  // component/keyed regions grouped so adjacent siblings retain their slots.
  const list=value.slice()
  let simple=true
  for (let i=0;i<list.length;i++) {
    const child=list[i]
    if (Array.isArray(child)) {
      if (!child.length) { simple=false; continue }
      const nested=hostChildren(child)
      if (development) validateKeys(nested, 'Fragment')
      list[i]=nested
      if (nested.some((v:any)=>v?.key!=null || typeof resolveType(v?.type)==='function' || Array.isArray(v))) simple=false
    } else if (child?.key!=null || typeof resolveType(child?.type)==='function') simple=false
  }
  if (!simple) return list
  // Empty slots still count when matching later unkeyed siblings.
  return list.flat()
}

// Native listeners may bypass our event system, so read the browser event.
let warnedRenderUpdates: Set<string> | undefined
const continuous = /^(?:(?:mouse|pointer)(?:enter|leave|move|out|over)|drag(?:enter|leave|over)?|scroll|touchmove|wheel)$/
export function deferredBatch(owner: Scope) {
  if (current === owner) return
  if (activeAction) return activeAction.transition && !activeAction.navigation ? activeAction : undefined
  if (isSyncBatch() || typeof window === 'undefined') return
  const event = window.event
  if (event && continuous.test(event.type)) return event
}
type Write = () => void
const pendingWrites = new WeakMap<ActionGroup | Event, Write[]>()
const continuousWrites = new WeakMap<Scope['root'], Set<Write>>()
// Continuous input waits for the scheduler on its own. A synchronous
// update on the same root includes that input, in submission order.
export function includeContinuous(owner: Scope) {
  const pending = continuousWrites.get(owner.root)
  if (!pending) return
  continuousWrites.delete(owner.root)
  for (const apply of pending) apply()
}
export function deferUpdate(key: ActionGroup | Event, owner: Scope, write: () => void) {
  const action = activeAction
  // Link a transition started after an await before the enclosing form
  // action can settle, even if its render is scheduled on a later task.
  if (action) assignAction(owner.root, action)
  let jobs = pendingWrites.get(key)
  if (!jobs) {
    const batch: (() => void)[] = []
    pendingWrites.set(key, batch)
    jobs = batch
    const release = action?.hold()
    const run = () => {
      pendingWrites.delete(key)
      try {
        flushPassive()
        if (runtime.hasUpdates()) flushUpdates()
        for (const apply of batch) apply()
        flushUpdates()
      } finally { release?.() }
    }
    if (!deferRender(run)) scheduleWork(run)
  }
  if ('transition' in key) jobs.push(() => { if (!owner.disposed) write() })
  else {
    let pending = continuousWrites.get(owner.root)
    if (!pending) continuousWrites.set(owner.root, pending = new Set())
    const apply = () => { if (pending.delete(apply) && !owner.disposed) write() }
    pending.add(apply)
    jobs.push(apply)
  }
}
// Urgent writes can overtake a transition. Preserve their original position
// so a functional update is replayed against the correct state on resume.
export type DeferredWrites<T> = { waiting: number, writes: T[], base?: unknown }
function insertNode(parent:Node,node:Node,before?:Node) {
  // Keep the Wasm list's anchors live during a yield without exposing
  // a partial mount. Cancelled scopes dispose these as ordinary markers.
  if (scheduledRender() && !committing && node.parentNode === parent && isCommitted(parent) && !isHydrating(parent) && !isHeadNode(node)) {
    // Reserve the move's position now. Subsequent mounts may also target
    // this anchor before the scheduled work gets to commit.
    const position = marker(parent)
    insert(parent, position, portalAnchor(parent, node, before))
    onInterrupt(() => remove(position))
    stageMutation(() => {
      insert(parent, node, position)
      remove(position)
    })
    return
  }
  if (scheduledRender() && !committing && !getOwner().hydratable && isCommitted(parent) &&
      !node.parentNode && !isMarker(node) && !current?.visibility && !current?.view && !current?.fragment &&
      !isSingleton(parent) && !isHeadNode(node)) {
    virtualize(node)
    stageMutation(() => revealNode(node))
    onInterrupt(() => remove(node as ChildNode))
  } else beforeMutation()
  insert(parent,node,portalAnchor(parent,node,before))
  if (current?.fragment) observeFragment(parent,node)
  if (current?.visibility && !isHeadNode(node)) observeHost(parent,node)
  if (current?.view) attachView(parent,node)
}
const host = {
  onInterrupt, stageMutation,
  undef: () => undefined,
  same: Object.is,
  call0: (fn: Function) => fn(),
  call1: (fn: Function, arg: unknown) => fn(arg),
  eagerState(update: Function, previous: unknown) {
    try {
      const next = update(previous)
      if (Object.is(next, previous)) return previous
      // Function-valued state must not be invoked a second time as an updater.
      return typeof next === 'function' ? () => next : next
    } catch {
      // Let the render retry the update under its normal error boundary.
      return update
    }
  },
  isFn: (v: unknown) => typeof v === 'function',
  fail(message: string) { throw new Error(message) },
  callback: (fn: Function) => fn,
  setter(fn: Function) {
    const owner = current
    let deferred: DeferredWrites<unknown> | undefined
    return (value:unknown) => {
      if (development && owner) {
        warnOutsideAct(owner)
        if (current && current !== owner && (current.classRender || current.renderingHooks) &&
          current.name && !owner.stateNode && !warnedRenderUpdates?.has(current.name)) {
          ;(warnedRenderUpdates ??= new Set()).add(current.name)
          const source = current.name, target = current.parent?.name || source
          withStack(null, () => console.error('Cannot update a component (`' + owner.name + '`) while rendering a different component (`' +
            source + '`). To locate the bad setState() call inside `' + source +
            '`, follow the stack trace as described in https://react.dev/link/setstate-in-render\n    at ' +
            target))
        }
      }
      if (owner) traceUpdate(owner)
      const key = owner && deferredBatch(owner)
      if (owner && key) {
        const queue: DeferredWrites<unknown> = deferred ?? { waiting: 0, writes: [] }
        const apply = () => {
          if (--queue.waiting || deferred !== queue) return
          deferred = undefined
          // A yielded render may already have consumed the Wasm state slot.
          // If interrupted, put these writes back ahead of the urgent write.
          if (scheduledRender() && !committing) onInterrupt(() => {
            if (owner.disposed || deferred) return
            deferred = queue
            queue.waiting++
            deferUpdate(key, owner, apply)
          })
          if (queue.writes.length === 1) return fn(queue.writes[0])
          fn((previous: unknown) => {
            let state = 'base' in queue ? queue.base : previous
            for (const write of queue.writes)
              state = typeof write === 'function' ? write(state) : write
            return state
          })
        }
        deferUpdate(key, owner, apply)
        deferred = queue
        queue.waiting++
        queue.writes.push(value)
        return
      }
      if (owner && activeAction) assignAction(owner.root)
      else owner?.root.interrupt?.(owner)
      if (owner && !current) includeContinuous(owner)
      if (deferred) {
        if (typeof value !== 'function') deferred = undefined
        else {
          const queue = deferred
          queue.writes.push(value)
          fn((previous: unknown) => {
            if (!('base' in queue)) queue.base = previous
            return value(previous)
          })
          return
        }
      }
      fn(value)
    }
  },
  microtask(fn:()=>void) {
    const job = () => {
      if (!runtime.hasUpdates()) return
      // An iframe insertion can run queued microtasks inside a ref callback.
      // Let the current commit finish before re-entering the renderer.
      if (committing) {
        Promise.resolve().then(job)
        return
      }
      flushPendingRoots()
      flushPassive()
      flushUpdates(fn)
    }
    if (activeAction) {
      const release = activeAction.hold()
      const run = () => {
        try { job() } finally { release() }
      }
      if (!deferRender(run)) queueMicrotask(run)
    } else if (!deferRender(job)) queueMicrotask(job)
  },
  makeSignal: (read: () => unknown, write: (v: unknown) => void) => new Signal(read, write),
  makeComputed: (read: () => unknown) => new Computed(read),
  isSignal,
  releaseTemplate,
  expandLeaves,
  releaseLeaves(roots: ChildNode[], values: TemplateView[], remove: boolean) {
    for (let i=0; i<roots.length; i++) {
      releaseTemplate(roots[i],values[i])
      if (remove) roots[i].remove()
    }
  },
  swapLeaves(parent: Node, roots: Node[], start: number, other: number) {
    const left = roots[start], right = roots[other], end = right.nextSibling
    parent.insertBefore(right,left)
    if (other > start+1) parent.insertBefore(left,end)
    roots[start] = right
    roots[other] = left
  },
  deleteLeaves(roots: ChildNode[], values: TemplateView[], start: number, gap: number) {
    for (let i=start; i<start+gap; i++) {
      releaseTemplate(roots[i],values[i])
      roots[i].remove()
    }
    roots.splice(start,gap)
  },
  mountTemplates(parent: Node, values: TemplateView[], first: TemplateView | undefined,
    start: number, count: number, before: Node | undefined,
    register: Register, connect: Function, retained?: Node[]) {
    // A validated keyed list needs no per-row registration until the first
    // tracked binding or structural slot. Promote through the current clone.
    let roots = first ? undefined : retained ?? new Array<Node>(count)
    let mounted = retained?.length ?? start
    function promote(...args: unknown[]) {
      if (roots) {
        roots.length = mounted
        expandLeaves(roots, values, register)
        roots = undefined
      }
      connect(...args)
    }
    // Ordinary lists may have getters. Reuse the initial read and return
    // the first unmatched value for MoonBit to mount without reading twice.
    let i = mounted, v = first ?? values[i]
    while (i < count) {
      const type = v.type, prototype = type.prepare(parent)
      do {
        const root = prototype.cloneNode(true)
        if (roots) roots[mounted++] = root
        else register(v, v.key, root)
        type.initialize(root, v.props, roots ? promote : connect)
        if (before) insert(parent, root, before)
        else parent.appendChild(root)
        if (++i === count) return roots
        v = values[i]
      } while (v?.type === type)
      if (first) return v
    }
  },
  flushCellQueue: Cell.flush,
  readSignal: (v: any) => v.value,
  makeRoot: (render: Function, unmount: Function) => ({
    preview(v: unknown) {
      try { render(v) } finally { unmount() }
    },
    render(v: unknown) {
      if (development && Array.isArray(v)) validateKeys(v, 'Root')
      flushPassive()
      const focused = typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null
      render(v)
      if (focused && focused !== document.body && document.activeElement === document.body && focused.isConnected)
        focused.focus({preventScroll: true})
      commit()
    },
    unmount() { flushPassive(); unmount(); commit(); flushPassive() },
  }),
  statePair: (value: unknown, setter: Function) => [value, setter],
  kind(v: any) {
    if (v == null || v==='' || typeof v==='boolean' || typeof v==='function' || typeof v==='symbol') return 8
    if (typeof v !== 'object') return 0
    if (isSignal(v)) return 4
    if (v.$$typeof === Symbol.for('react.portal')) return 7
    if (v.type === Fragment && v.props.ref!=null) return 2
    if (Array.isArray(v) || v.type === Fragment) return 3
    if (v.$$typeof!==Symbol.for('react.element')) {
      if (typeof resolveType(v.type) === 'function') return 2
      if (typeof v.type === 'string') return 1
    }
    if (v.type?.clone) return 5
    if (iteratorFor(v)) return 3
    if (!current) throw invalidChild(v)
    handleError(current,invalidChild(v),true)
    return 8 // An empty anchor until the error boundary renders.
  },
  tag: (v: any) => v?.type ?? v?.containerInfo,
  key: (v: any) => v?.key == null ? '' : v.type?.clone ? v.key : '$'+v.key,
  // Only a mismatched suffix needs an index. Keep string hashing in the
  // engine that owns the keys and pass the map to MoonBit as an externref.
  keyIndex: () => new Map<string, number>(),
  indexKey: (index: Map<string, number>, key: string, i: number) => index.set(key, i),
  findKey: (index: Map<string, number>, key: string) => index.get(key) ?? -1,
  props: (v: VNode) => v.props,
  children(v: VNode) {
    if (v.$$typeof === Symbol.for('react.portal')) return (v as unknown as { children: unknown }).children
    if(v.type==='title') {
      const children=v.props.children
      const title=Array.isArray(children)?children.length===1 ? children[0] : null : children
      return title==null?undefined:String(title)
    }
    if (v.type === 'textarea' || v.type === 'noscript') return undefined
    const children=Array.isArray(v) ? v : v.props ? v.props.children : asArray(v)
    if (development && typeof v.type === 'string') {
      if (typeof children === 'function') warnFunctionChild(children, v.type, current?.name)
      if (typeof children === 'object' && !Array.isArray(children) && iteratorFor(children)) {
        if (typeof children.next === 'function') warnIterator(v.type, current?.name)
        if (children instanceof Map)
          console.error('Using Maps as children is not supported. Use an array of keyed ReactElements instead.\n    at ' + v.type + (current?.name ? '\n    at ' + current.name : ''))
        const items = asArray(children)
        validateKeys(items, v.type, false, true)
        return items
      }
    }
    const result = hostChildren(children)
    if (development && Array.isArray(result)) {
      if (typeof v.type === 'string')
        for (const child of result) if (typeof child === 'function') warnFunctionChild(child, v.type, current?.name)
      validateKeys(result, typeof v.type === 'string' ? v.type : 'Root')
    }
    return result
  },
  count: (v: any) => Array.isArray(v) ? v.length : v == null ? 0 : 1,
  item: (v: unknown, i: number) => Array.isArray(v) ? v[i] : v,
  templateList: (values: VNode[]) => keyedLists.get(values),
  templatePrefix(prev: VNode[] | undefined, next: VNode[], values: VNode[]) {
    // Validate the public array against its private snapshot while matching.
    // Only the new tail needs template checks on an append.
    if (values.length !== next.length) return -1
    let i = 0
    if (prev) {
      const end = Math.min(prev.length,next.length)
      while (i < end && prev[i] === next[i]) {
        if (values[i] !== next[i]) return -1
        i++
      }
    }
    for (let j=i; j<next.length; j++) {
      const v = next[j]
      if (v !== values[j] || typeof v.type !== 'object' || !(v.type as any)?.clone) return -1
    }
    return i
  },
  templateExchange: exchangeIndex,
  templateDeletion(prev: VNode[], next: VNode[], start: number) {
    const gap = prev.length - next.length
    for (let i=start; i<next.length; i++) if (prev[i+gap] !== next[i]) return false
    return true
  },
  disjointTemplates(prev: TemplateView[], next: TemplateView[]) {
    // Compare by length then lexically so sequential IDs stay ordered across
    // digit boundaries. Overlapping ranges still need exact key checks.
    let low = prev[0].key, high = low
    for (let i=1; i<prev.length; i++) {
      const key = prev[i].key
      if (keyBefore(key, low)) low = key
      else if (keyBefore(high, key)) high = key
    }
    let keys: Set<string> | undefined
    for (let i=0; i<next.length; i++) {
      const key = next[i].key
      if (keyBefore(high, key) || keyBefore(key, low)) continue
      if (!keys) {
        keys = new Set()
        for (let j=0; j<prev.length; j++) keys.add(prev[j].key)
      }
      if (keys.has(key)) return false
    }
    return true
  },
  // 0 = replace, 1 = render, 2 = reuse, 3 = patch a scalar template.
  matchComponent(prev: VNode, next: VNode | null, dirty: number) {
    if (prev.type !== next?.type || prev.key !== next.key) return 0
    if (dirty) return 1
    if (prev === next) return 2
    if (current?.visibility?.replaying || prev.props.ref !== next.props.ref) return 1
    const prop = (next.type as any)[textProp]
    if (prop && current && !current.visibility && !current.view && !current.root.hydratable &&
        !current.root.server && !current.root.replaying && !current.root.transitionError) {
      const a = prev.props[prop], b = next.props[prop]
      if ((typeof a === 'number' || typeof a === 'string') && typeof a === typeof b)
        return Object.is(a, b) ? 2 : 3
    }
    return resolveType(next.type)[compare]?.(prev.props, next.props) ? 2 : 1
  },
  patchTextTemplate(root: Node, view: TemplateView, v: VNode) {
    // The compiler creates a private, single-slot array on mount. Keep its
    // committed value current for a later transition to a binding or subtree.
    const node = root.lastChild
    if (node?.nodeType !== 3 || typeof view.props[0] === 'object') return false
    const value = v.props[(v.type as any)[textProp]]
    if (scheduledRender() && !committing && isCommitted(node)) {
      const previous = view.props[0]
      onInterrupt(() => { view.props[0] = previous })
      stageMutation(() => writeText(node as Text, value))
    } else (node as Text).data = String(value)
    view.props[0] = value
    return true
  },
  newScope: (parent:Node,retry:()=>void,lookup:(start?:boolean)=>Node|undefined) => new Scope(parent,retry,lookup),
  requestRestart(s:Scope) { s.rerender=true },
  renderComponent, finishScope:finish, disposeScope:dispose,
  finishElement(el:HTMLElement,props:Props) {
    try {
      if (development && !current && getOwner().hostFailure) return
      if (getOwner().hydration?.interrupted && getOwner().mismatch) return
      if (scheduledRender() && !committing && isCommitted(el) && !isHydrating(el) && !isHeadNode(el)) {
        stageMutation(() => {
          finishElement(el,props,isSignal)
          if (pendingHTML.delete(el)) setProp(el,'dangerouslySetInnerHTML',props.dangerouslySetInnerHTML,undefined)
        })
        return
      }
      finishElement(el,props,isSignal)
      if (development) mountedHosts.add(el)
      if (pendingHTML.delete(el)) setProp(el,'dangerouslySetInnerHTML',props.dangerouslySetInnerHTML,undefined)
      if (isHeadNode(el)) updateHead(el,props)
      else if (current?.visibility) refreshHost(el)
    } catch (error) { hostError(error, !development || !mountedHosts.has(el)) }
  },
  releaseElement(el:HTMLElement, vnode:VNode) { if (releaseHead(el,vnode.props) === false) return true; detachView(el); releaseFragment(el); releaseHost(el); releaseElement(el); return isSingleton(el) },
  nextSibling, withPortal,
  marker(parent: Node) {
    const node = marker(parent)
    if (scheduledRender() && !committing) onInterrupt(() => remove(node))
    return node
  },
  element: (v:VNode,parent:Node,before?:Node) => element(v.type as string,parent,v.props,before),
  // Suspended, ordinary children, one compatible template, or identical.
  matchRoot(prev: TemplateView | undefined, v: TemplateView | undefined) {
    if (v === undefined) return -1
    if (!v || typeof v !== 'object' || Array.isArray(v)) return 0
    if (prev) return prev === v ? 2 : +(prev.type === v.type && prev.key === v.key)
    return typeof v.type === 'object' && v.type?.clone && v.key === '' ? 1 : 0
  },
  mountTemplate(v: TemplateView, parent: Node, before: Node | undefined, connect: Function) {
    const node = v.type.clone(parent)
    v.type.initialize(node, v.props, connect)
    insertNode(parent, node, before)
    return node
  },
  patchTemplate: (node: Node, v: TemplateView, prev: TemplateView, connect: Function) =>
    v.type.patch(node, v.props, prev.props, connect),
  text: (v: unknown,parent:Node) => textNode(text(v),parent),
  setText(node: Text, v: unknown) {
    if (scheduledRender() && !committing && isCommitted(node)) stageMutation(() => writeText(node, v))
    else writeText(node, v)
  },
  setProp(el:HTMLElement,name:string,value:any,prev:any) {
    if (updateBinding(el,name,value)) return
    setProp(el,name,value,prev)
  },
  diffProps,
  insert: insertNode,
  remove(node:ChildNode) {
    beforeMutation()
    releaseFragment(node)
    releaseHost(node)
    releasePortal(node)
    if (isSingleton(node)) return
    if (!node.parentNode && !isMarker(node)) {
      hostError(new DOMException('The node to be removed is not a child of this node.', 'NotFoundError'), false)
    } else remove(node)
  },
  clear,
  clearList(parent: Element, first: Node, last: Node, end?: Text) {
    if (scheduledRender() || parent.firstChild !== first || isSingleton(parent)) return false
    if (end) {
      if (parent.lastChild !== end || last.nextSibling !== end) return false
      parent.replaceChildren(end)
    } else {
      if (parent.lastChild !== last) return false
      parent.replaceChildren()
    }
    return true
  },
}

const imports = {
    host,
    'moonbit:ffi': { make_closure: (fn: Function, context: unknown) => fn.bind(null, context) },
  }
export const runtime = new WebAssembly.Instance(wasm, imports).exports as Record<string, (...args: any[]) => any>

trackScheduling(runtime.setScheduled)

// Layout effects can schedule another render in the same commit. Drain that
// work before returning from act/flushSync, including nested class updates.
export function flushUpdates(flush:()=>void = runtime.flushSync, passive = false) {
  // A layout update can already be queued when act starts. Drain the
  // previous commit's effects before that update replaces their callbacks.
  if (passive) flushPassive()
  function wave() {
    flush()
    commit()
    if (passive || runtime.hasUpdates()) flushPassive()
  }
  for (let depth=1; depth<maxWaves; depth++) {
    wave()
    if (!runtime.hasUpdates()) return
  }
  observeLastWave(wave)
  checkUpdateLimit(!!runtime.hasUpdates())
}
