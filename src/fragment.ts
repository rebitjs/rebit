import { development } from './development.js'
import { replayMount, enqueue, attach, current, scope, slot, type Ref, type Scope } from './lifecycle.js'
import { hidden, observe, portalTargets } from './visibility.js'
import { isMarker, nextSibling } from './markers.js'
import type { Props } from './jsx-runtime.js'

type Observer = IntersectionObserver | ResizeObserver
type Listener = {
  type: string
  callback: EventListenerOrEventListenerObject
  listener: EventListenerOrEventListenerObject
  options: AddEventListenerOptions
  abort: () => void
}
type Child = Node & { reactFragments?: Set<FragmentInstance> }
const subscriptions = new WeakMap<Node, () => void>()
function range(node: Node) {
  const range = node.ownerDocument!.createRange()
  range.selectNodeContents(node)
  return range
}

// The handle follows the top-level host children, including children mounted
// later by a stateful descendant. No wrapper element is inserted into the DOM.
export class FragmentInstance {
  private nodes = new Set<Child>()
  private listeners = new Set<Listener>()
  private observers = new Set<Observer>()
  private exiting = new Set<Element>()
  private target: DocumentFragment
  private ref?: Ref<FragmentInstance>
  private detach?: () => void
  constructor(readonly owner: Scope) {
    this.target = (owner.container!.ownerDocument ?? document).createDocumentFragment()
  }
  // The fragment's backing instance is a Rebit scope.
  get _fragmentFiber() {
    return this.owner
  }
  update(ref: Ref<FragmentInstance>) {
    if (ref === this.ref) return
    const mounting = this.ref === undefined
    this.detach?.()
    this.ref = ref
    this.detach = undefined
    if (ref)
      enqueue('layout', () => {
        const mount = () => {
          if (!this.owner.disposed && this.ref === ref) this.detach = attach(ref, this)
        }
        mount()
        if (development && mounting && this.owner.replayMount)
          replayMount('ref', () => {
            if (this.ref !== ref) return
            this.detach?.()
            this.detach = undefined
          }, mount)
      })
  }
  disconnect() {
    this.update(null)
    for (const record of this.listeners) record.abort()
    for (const node of this.nodes) this.remove(node)
    for (const observer of this.observers) this.unobserveUsing(observer)
    this.exiting.clear()
  }
  add(node: Child) {
    if (this.nodes.has(node)) return
    this.exiting.delete(node as Element)
    this.nodes.add(node)
    ;(node.reactFragments ??= new Set()).add(this)
    for (const { type, listener, options } of this.listeners) node.addEventListener(type, listener, options)
    if (node.nodeType === 1) for (const observer of this.observers) observer.observe(node as Element)
  }
  remove(node: Child) {
    if (!this.nodes.delete(node)) return
    node.reactFragments?.delete(this)
    for (const { type, listener, options } of this.listeners)
      node.removeEventListener(type, listener, options)
    if (node.nodeType !== 1) return
    const el = node as Element
    for (const observer of this.observers) {
      // Keep intersection targets for the last exit record. Resize observers
      // need no final record. An Activity may reveal the same node again.
      if ('thresholds' in observer && !this.owner.disposed && typeof requestAnimationFrame === 'function') {
        if (this.exiting.has(el)) continue
        this.exiting.add(el)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!this.exiting.delete(el)) return
            for (const pending of this.observers) if ('thresholds' in pending) pending.unobserve(el)
          })
        )
      } else observer.unobserve(el)
    }
  }
  private ordered() {
    return [...this.nodes].sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1))
  }
  private moveFocus(last: boolean, options?: FocusOptions) {
    const candidates: HTMLElement[] = []
    for (const node of this.ordered())
      if (node.nodeType === 1) {
        const element = node as HTMLElement
        candidates.push(element, ...element.querySelectorAll<HTMLElement>('*'))
      }
    for (const element of last ? candidates.reverse() : candidates) {
      if (!element.focus || element.hidden || element.closest('[inert]')) continue
      element.focus(options)
      if (element.ownerDocument.activeElement === element) return
    }
  }
  focus(options?: FocusOptions) {
    this.moveFocus(false, options)
  }
  focusLast(options?: FocusOptions) {
    this.moveFocus(true, options)
  }
  blur() {
    for (const node of this.nodes) {
      const active = node.ownerDocument?.activeElement as HTMLElement | null
      if (active && node.contains(active)) active.blur()
    }
  }
  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject,
    config: boolean | AddEventListenerOptions = {}
  ) {
    const options = typeof config === 'boolean' ? { capture: config } : { ...config }
    if (!callback || options.signal?.aborted || this.owner.disposed) return
    for (const entry of this.listeners)
      if (entry.type === type && callback === entry.callback && !!options.capture === !!entry.options.capture)
        return
    const abort = () => {
      if (!this.listeners.delete(record)) return
      for (const node of this.nodes) node.removeEventListener(type, listener, options)
      this.target.removeEventListener(type, listener, options)
      options.signal?.removeEventListener('abort', abort)
    }
    const listener: EventListenerOrEventListenerObject = !options.once
      ? callback
      : function (this: EventTarget, event: Event) {
          if (options.once) abort()
          if (typeof callback === 'function') callback.call(this, event)
          else callback.handleEvent(event)
        }
    // Manage abort once for the entire fragment. Passing the same signal to
    // individual targets can later remove a replacement registration.
    const { signal, ...native } = options
    const record = { type, callback, listener, options: native, abort }
    this.listeners.add(record)
    signal?.addEventListener('abort', abort, { once: true })
    this.target.addEventListener(type, listener, native)
    for (const node of this.nodes) node.addEventListener(type, listener, native)
  }
  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject,
    options: boolean | EventListenerOptions = {}
  ) {
    const capture = typeof options === 'boolean' ? options : !!options.capture
    for (const entry of this.listeners)
      if (entry.type === type && entry.callback === callback && capture === !!entry.options.capture)
        entry.abort()
  }
  dispatchEvent(event: Event) {
    if (this.owner.disposed) return true
    const result = this.target.dispatchEvent(event)
    return event.bubbles && !event.cancelBubble ? this.owner.container!.dispatchEvent(event) : result
  }
  observeUsing(observer: Observer) {
    if (this.observers.has(observer)) return
    if (development && this.nodes.size && [...this.nodes].every(node => node.nodeType === 3))
      console.error('observeUsing() was called on a FragmentInstance with only text children. Observers do not work on text nodes.')
    this.observers.add(observer)
    for (const node of this.nodes) if (node.nodeType === 1) observer.observe(node as Element)
  }
  unobserveUsing(observer: Observer) {
    if (!this.observers.delete(observer)) {
      if (development && !this.owner.disposed) console.error('You are calling unobserveUsing() with an observer that is not being observed with this fragment instance. First attach the observer with observeUsing()')
      return
    }
    if ('thresholds' in observer) for (const node of this.exiting) observer.unobserve(node)
    for (const node of this.nodes) if (node.nodeType === 1) observer.unobserve(node as Element)
  }
  getClientRects() {
    return this.ordered().flatMap(node =>
      Array.from((node.nodeType === 3 ? range(node) : (node as Element)).getClientRects())
    )
  }
  getRootNode() {
    return this.owner.disposed ? this : this.owner.container!.getRootNode()
  }
  private after(start = this.owner.lookup?.(true)) {
    let node = start
    while (node && isMarker(node)) node = nextSibling(node) ?? undefined
    return node
  }
  compareDocumentPosition(other: Node) {
    if (this.owner.disposed) return 1
    const parent = this.owner.container!
    if (other.contains(parent)) return this.nodes.size ? 2 | 8 : other === parent ? 8 | 32 : 2 | 8 | 32
    for (const child of this.nodes) if (child.contains(other)) return child.parentNode === parent ? 16 : 32
    const start = this.ordered()[0]
    const portal = this.owner.portal
    if (start) {
      if (portal?.target === parent) return 32
      return start.compareDocumentPosition(other)
    }
    // Empty fragments have no bounding node. Use their logical anchor so
    // a portal still has an order with respect to its original siblings.
    const next = portal?.target === parent ? this.after(portal.marker) : this.after()
    if (next) return 32 | (next === other || next.contains(other) ? 4 : next.compareDocumentPosition(other))
    return 32 | (parent.contains(other) ? 2 : parent.compareDocumentPosition(other))
  }
  scrollIntoView(alignToTop = true) {
    if (this.owner.disposed) return
    if (typeof alignToTop !== 'boolean')
      throw Error(
        'FragmentInstance.scrollIntoView() does not support scrollIntoViewOptions. Use the alignToTop boolean instead.'
      )
    const parent = this.owner.container!
    const nodes = [...this.nodes]
    const logical = nodes.some(n => n.parentNode !== parent) ? nodes : this.ordered()
    let target: Node | undefined = logical.at(alignToTop ? 0 : -1)
    if (!target) {
      const next = this.after()
      const prev = next ? next.previousSibling : parent.lastChild
      target = (alignToTop ? (next ?? prev) : (prev ?? next)) ?? (parent as ShadowRoot).host ?? parent
    }
    if (development && target.nodeType === 11 && !target.isConnected)
      console.warn('You are attempting to scroll a FragmentInstance that is only mounted inside a detached DocumentFragment. No scroll was performed.')
    if (target.nodeType === 3) {
      const rect = range(target).getBoundingClientRect()
      const view = target.ownerDocument!.defaultView!
      view.scrollTo(view.scrollX, view.scrollY + (alignToTop ? rect.top : rect.bottom - view.innerHeight))
    } else (target as HTMLElement).scrollIntoView?.(alignToTop)
  }
}
export function renderFragment(props: Props) {
  const owner = scope()
  const handle = slot(() => {
    const instance = new FragmentInstance(owner)
    ;(owner.disposers ??= []).push(() => instance.disconnect())
    return instance
  })
  owner.fragment = handle
  handle.update(props.ref)
  return props.children
}
export function observeFragment(parent: Node, node: Node) {
  if (isMarker(node) || subscriptions.has(node)) return
  const fragments: FragmentInstance[] = []
  const visibility = current?.visibility
  for (let s = current; s; s = s.parent) {
    if (s.fragment?.owner === s && (s.container === parent || portalTargets.has(parent)))
      fragments.push(s.fragment)
  }
  if (!fragments.length) return
  const refresh = () => {
    for (const fragment of fragments) {
      if (hidden(visibility)) fragment.remove(node)
      else fragment.add(node)
    }
  }
  // Initial associations follow ancestor order. When an Activity reconnects,
  // the inner fragment reconnects before its outer owner.
  fragments.reverse()
  refresh()
  fragments.reverse()
  const stop = visibility && observe(visibility, refresh)
  subscriptions.set(node, () => {
    stop?.()
    for (const fragment of fragments) fragment.remove(node)
  })
}
export function releaseFragment(node: Node) {
  subscriptions.get(node)?.()
  subscriptions.delete(node)
}
