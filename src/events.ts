import { current, enqueue, getOwner, reportGlobalError } from './lifecycle.js'
import { actionSequence } from './actions.js'
import { isMarker, nextSibling } from './markers.js'
import { changed, fieldEvents, isField, listenFields } from './fields.js'

type Binding = {
  root?: Root
  prop: string
  capture: boolean
  fn: (event: Event) => void
  events: string[]
  release?: () => void
}
type Root = {
  outlets?: Map<Node, Outlet>
  container: Node
  flushFields: () => void
  stopFields?: () => void
  listeners: Map<string, () => void>
  mouseDown?: boolean
  selection?: string
  space?: boolean
  composition?: { target: Node; text: string }
}
// Environments delegating clicks to the document lose events stopped at
// a nested portal container before they can reach the document listener.
let documentClicks = false
export function configureEvents(options: { documentClicks: boolean }) {
  documentClicks = options.documentClicks
}
const roots = new WeakMap<Node, Root>()
type Outlet = { count: number; listeners: Map<string, () => void> }
type Portal = { root: Root; parent: Node; target: Node; marker: Node }
const portals = new WeakMap<Node, Portal>()
const portalNodes = new WeakMap<Node, Portal>()
const portalParents = new WeakMap<Node, Node>()
let activePortal: Portal | undefined
export function currentPortal(): Portal | undefined {
  return activePortal ?? current?.portal
}
export function withPortal(parent: Node, target: Node, marker: Node, render: () => void) {
  let portal = portals.get(marker)
  if (!portal) {
    const root = roots.get(parent) ?? currentPortal()?.root
    if (!root) return render()
    portal = { root, parent, target, marker }
    portals.set(marker, portal)
    const outlets = (root.outlets ??= new Map())
    let outlet = outlets.get(target)
    if (!outlet) {
      if (target.nodeType === 1) (target as HTMLElement).onclick ??= enableBubbling
      outlets.set(target, (outlet = { count: 0, listeners: new Map() }))
      for (const name of root.listeners.keys()) listen(root, name, target, outlet.listeners)
    }
    outlet.count++
  }
  const previous = activePortal
  activePortal = portal
  try {
    render()
  } finally {
    activePortal = previous
  }
}
// Portals sharing a container have independent sibling lists. An addition
// at the end of one list must not insert before another portal's first node.
export function portalAnchor(parent: Node, node: Node, before?: Node) {
  const portal = currentPortal()
  if (portal?.target !== parent) return before
  portalNodes.set(node, portal)
  let cursor: Node | null | undefined = before
  while (cursor && portalNodes.get(cursor) === portal) {
    if (!isMarker(cursor)) return before
    cursor = nextSibling(cursor)
  }
  return cursor ? undefined : before
}
export function releasePortal(marker: Node) {
  const portal = portals.get(marker)
  if (!portal) return
  portals.delete(marker)
  const { root, target } = portal
  const outlet = root.outlets!.get(target)!
  if (--outlet.count === 0) {
    for (const release of outlet.listeners.values()) release()
    root.outlets!.delete(target)
  }
}
function parentOf(node: Node) {
  return portalParents.get(node) ?? node.parentNode
}
function inside(node: Node, target: Node) {
  for (let n: Node | null = target; n; n = parentOf(n)) if (n === node) return true
  return false
}
const handlers = new WeakMap<Node, Map<string, Binding>>()
const aliases: Record<string, string[]> = {
  onSelect: [
    'focusin',
    'focusout',
    'keydown',
    'keyup',
    'mousedown',
    'mouseup',
    'dragend',
    'contextmenu',
    'selectionchange',
  ],
  onBeforeInput: [
    'beforeinput',
    'textInput',
    'keypress',
    'compositionend',
    'compositionstart',
    'keydown',
    'keyup',
    'focusout',
    'mousedown',
  ],
  onDoubleClick: ['dblclick'],
  onChange: ['input', 'change', 'click'],
  onFocus: ['focusin'],
  onBlur: ['focusout'],
  onMouseEnter: ['mouseover', 'mouseout'],
  onMouseLeave: ['mouseout'],
  onPointerEnter: ['pointerover', 'pointerout'],
  onPointerLeave: ['pointerout'],
}
const keys: Record<string, string> = {
  Esc: 'Escape',
  Spacebar: ' ',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Del: 'Delete',
  Win: 'OS',
  Apps: 'ContextMenu',
  Scroll: 'ScrollLock',
  MozPrintableKey: 'Unidentified',
}
const codes: Record<number, string> = {
  8: 'Backspace',
  9: 'Tab',
  12: 'Clear',
  13: 'Enter',
  16: 'Shift',
  17: 'Control',
  18: 'Alt',
  19: 'Pause',
  20: 'CapsLock',
  27: 'Escape',
  32: ' ',
  33: 'PageUp',
  34: 'PageDown',
  35: 'End',
  36: 'Home',
  37: 'ArrowLeft',
  38: 'ArrowUp',
  39: 'ArrowRight',
  40: 'ArrowDown',
  45: 'Insert',
  46: 'Delete',
  144: 'NumLock',
  145: 'ScrollLock',
  224: 'Meta',
}
function charCode(e: KeyboardEvent) {
  const code = e.charCode ?? e.keyCode
  if (!code && e.keyCode === 13) return 13
  return code === 10 || code === 13 ? 13 : code >= 32 ? code : 0
}
function keyName(e: KeyboardEvent) {
  const key = keys[e.key] ?? e.key
  if (key && key !== 'Unidentified') return key
  if (e.type === 'keypress') return charCode(e) === 13 ? 'Enter' : String.fromCharCode(charCode(e))
  if (e.keyCode >= 112 && e.keyCode <= 123) return 'F' + (e.keyCode - 111)
  return codes[e.keyCode] ?? 'Unidentified'
}
let lastMove: MouseEvent | undefined
let dx = 0,
  dy = 0
function synthetic(event: Event, type: string, target = event.target, relatedTarget?: EventTarget | null) {
  let stopped = false,
    prevented = event.defaultPrevented ?? event.returnValue === false
  const mouse = event as MouseEvent
  if (type === 'mousemove' && mouse !== lastMove) {
    dx = lastMove ? mouse.screenX - lastMove.screenX : 0
    dy = lastMove ? mouse.screenY - lastMove.screenY : 0
    lastMove = mouse
  }
  const keyboard = event as KeyboardEvent
  const extra: any = {
    type,
    target,
    currentTarget: null,
    nativeEvent: event,
    persist() {},
    isPersistent: () => true,
    isDefaultPrevented: () => prevented,
    preventDefault() {
      prevented = true
      event.preventDefault()
    },
    stopPropagation() {
      stopped = true
      event.stopPropagation()
    },
    isPropagationStopped: () => stopped,
  }
  if (relatedTarget !== undefined) extra.relatedTarget = relatedTarget
  if (type.startsWith('key')) {
    extra.key = keyName(keyboard)
    extra.charCode = type === 'keypress' ? charCode(keyboard) : 0
    extra.keyCode = type === 'keypress' ? 0 : keyboard.keyCode
    extra.which = extra.charCode || extra.keyCode
  }
  if (type.startsWith('mouse')) {
    extra.movementX = mouse.movementX ?? (type === 'mousemove' ? dx : 0)
    extra.movementY = mouse.movementY ?? (type === 'mousemove' ? dy : 0)
  }
  if (type === 'wheel') {
    const wheel = event as any
    extra.deltaX = wheel.deltaX ?? -(wheel.wheelDeltaX || 0)
    extra.deltaY = wheel.deltaY ?? -(wheel.wheelDeltaY || wheel.wheelDelta || 0)
  }
  return new Proxy(event, {
    get(native, key) {
      if (key === 'defaultPrevented') return prevented
      if (Object.hasOwn(extra, key)) return extra[key]
      const value = Reflect.get(native, key, native)
      return typeof value === 'function' ? value.bind(native) : value
    },
    set(_, key, value) {
      extra[key] = value
      return true
    },
  }) as any
}

const mediaEvents =
  'abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting'.split(
    ' '
  )
const media = new Set(mediaEvents)
const selectionRoots = new WeakMap<Document, number>()
function selectionChanged(this: Document, event: Event) {
  const active = this.activeElement as HTMLInputElement | null
  const root = active && roots.get(active)
  if (root) select(root, event, active)
}
const targetEvents: Record<string, string[]> = {
  audio: mediaEvents,
  video: mediaEvents,
  img: ['load', 'error'],
  input: ['invalid'],
  textarea: ['invalid'],
  select: ['invalid'],
  dialog: ['cancel', 'close', 'beforetoggle', 'toggle'],
  details: ['toggle'],
  iframe: ['load'],
  link: ['load', 'error'],
  script: ['load', 'error'],
  image: ['load', 'error'],
  source: ['error'],
  embed: ['load'],
  object: ['load'],
}
function bubbleAtTarget(e: Event) {
  const root = roots.get(e.target as Node)
  if (root && e.currentTarget === e.target && (!e.bubbles || media.has(e.type))) dispatch(root, e, false)
}
// Assigning src as a property at commit asks the browser to dispatch a new
// load for a cached image whose first event occurred during rendering.
const mountingImages = new WeakSet<Node>()
export function mountImage(image: HTMLImageElement) {
  mountingImages.add(image)
  enqueue('insertion', () => {
    if (!mountingImages.delete(image)) return
    const sources = image.getAttribute('srcset')
    const src = image.getAttribute('src')
    if (sources) image.srcset = sources
    else if (src) image.src = src
  })
}
export function registerHost(node: Node, parent: Node) {
  const portal = currentPortal()
  let root = portal?.target === parent ? portal.root : roots.get(parent)
  const tag = (node as Element).localName
  const field = isField(tag)
  if (!root && field) {
    // A compiled template can mount a field into an unregistered, detached
    // clone. Its render owner still identifies the event container.
    const container = getOwner().container
    if (container) root = roots.get(container)
  }
  if (!root) return
  if (portal?.target === parent) portalParents.set(node, portal.parent)
  roots.set(node, root)
  // Only install field restoration when the root acquires a form control.
  // Synthetic edits must run first, so register those listeners before it.
  if (field && !root.stopFields) {
    for (const name of fieldEvents) listen(root, name)
    root.stopFields = listenFields(root.container, root.flushFields)
  }
  const types = targetEvents[tag]
  if (types) for (const name of types) node.addEventListener(name, bubbleAtTarget)
}
export function listenPopover(el: HTMLElement) {
  el.addEventListener('beforetoggle', bubbleAtTarget)
  el.addEventListener('toggle', bubbleAtTarget)
}
type Submit = (event: SubmitEvent, transitioned?: boolean) => void
const submissions = new WeakMap<Node, Submit>()
export function listenSubmit(form: HTMLFormElement, submit: Submit) {
  submissions.set(form, submit)
  const root = roots.get(form)
  if (root) listen(root, 'submit')
  else form.addEventListener('submit', submit)
}
export function listenEvents(container: Node, flushFields: () => void) {
  const previous = roots.get(container)
  const root: Root = { container, flushFields, listeners: new Map() }
  roots.set(container, root)
  for (const name of ['touchstart', 'touchmove', 'wheel', 'selectionchange']) listen(root, name)
  return () => {
    root.stopFields?.()
    for (const release of root.listeners.values()) release()
    for (const outlet of root.outlets?.values() ?? [])
      for (const release of outlet.listeners.values()) release()
    if (previous) roots.set(container, previous)
    else roots.delete(container)
  }
}
function listen(root: Root, name: string, container = root.container, listeners = root.listeners) {
  if (listeners.has(name)) return
  if (listeners === root.listeners && root.outlets) {
    for (const [target, outlet] of root.outlets) listen(root, name, target, outlet.listeners)
  }
  if (name === 'selectionchange') {
    if (listeners !== root.listeners) return
    const doc = root.container.ownerDocument ?? (root.container as Document)
    const count = selectionRoots.get(doc) ?? 0
    if (!count) doc.addEventListener(name, selectionChanged, false)
    selectionRoots.set(doc, count + 1)
    root.listeners.set(name, () => {
      const remaining = (selectionRoots.get(doc) ?? 1) - 1
      if (remaining) selectionRoots.set(doc, remaining)
      else {
        doc.removeEventListener(name, selectionChanged, false)
        selectionRoots.delete(doc)
      }
    })
    return
  }
  // A portal may physically sit inside another root or its own root. Deliver
  // each phase only at the nearest container for this logical event path.
  function accepts(event: Event) {
    if (!root.outlets?.size) return true
    for (let n = event.target as Node | null; n; n = n.parentNode) {
      if (portalParents.has(n) && roots.get(n) === root) return n.parentNode === container
      if (n === root.container) break
    }
    return container === root.container
  }
  const capture = (event: Event) => {
    if (!accepts(event)) return
    dispatch(root, event, true)
    if (
      (name === 'scroll' || name === 'scrollend') &&
      !event.bubbles &&
      !event.cancelBubble &&
      roots.get(event.target as Node) === root
    ) {
      // Media and scroll events reach their target without a native bubble.
      const target = event.target!
      const bubbleAtTarget = (e: Event) => {
        if (e === event) dispatch(root, e, false)
      }
      target.addEventListener(name, bubbleAtTarget, { once: true })
      queueMicrotask(() => target.removeEventListener(name, bubbleAtTarget))
    }
  }
  const bubble = (event: Event) => {
    if (documentClicks && name === 'click' && event.cancelBubble) return
    if (accepts(event)) dispatch(root, event, false)
  }
  const passive = /^(touchstart|touchmove|wheel)$/.test(name)
  container.addEventListener(name, capture, { capture: true, passive })
  if (!media.has(name)) container.addEventListener(name, bubble, { passive })
  listeners.set(name, () => {
    container.removeEventListener(name, capture, true)
    if (!media.has(name)) container.removeEventListener(name, bubble)
  })
}

type Call = [Node, Pick<Binding, 'fn'>]
function invoke(calls: Call[], event: any) {
  const errors = []
  for (const [node, binding] of calls) {
    if (event.isPropagationStopped()) break
    event.currentTarget = node
    const fn = binding.fn
    try {
      fn(event)
    } catch (error) {
      errors.push(error)
    }
    event.currentTarget = null
  }
  for (const error of errors) reportGlobalError(error)
}
function collect(
  root: Root,
  target: Node | null,
  name: string,
  capture: boolean,
  prop?: string,
  exclude?: Node | null
) {
  const calls: Call[] = []
  for (let n = target; n && n !== root.container; n = parentOf(n)) {
    if (exclude && inside(n, exclude)) break
    const records = handlers.get(n)
    if (records)
      for (const binding of records.values()) {
        if (binding.root !== root) continue
        if (binding.capture !== capture || !binding.events.includes(name)) continue
        if (
          prop
            ? binding.prop !== prop
            : /^(onChange|onSelect|onBeforeInput|on(Mouse|Pointer)(Enter|Leave))$/.test(binding.prop)
        )
          continue
        if (
          (n as HTMLButtonElement).disabled &&
          /^(button|input|select|textarea)$/.test((n as Element).localName) &&
          /^on(Click|DoubleClick|Mouse(Down|Move|Up|Enter))$/.test(binding.prop)
        )
          continue
        calls.push([n, binding])
      }
    if (!capture && (name === 'scroll' || name === 'scrollend')) break
  }
  return capture ? calls.reverse() : calls
}
function enterLeave(root: Root, event: MouseEvent) {
  const fromTarget = event.type.endsWith('out')
  const target = event.target as Node
  const other = (event.relatedTarget as Node)?.nodeType ? (event.relatedTarget as Node) : null
  const related = other && roots.get(other) === root ? other : null
  if (!fromTarget && related) return
  const from = fromTarget ? target : null,
    to = fromTarget ? related : target
  if (from === to) return
  const prefix = event.type.startsWith('mouse') ? 'Mouse' : 'Pointer'
  const view = target.ownerDocument?.defaultView
  if (from)
    invoke(
      collect(root, from, event.type, false, 'on' + prefix + 'Leave', to),
      synthetic(event, prefix.toLowerCase() + 'leave', from, to ?? view)
    )
  if (to)
    invoke(
      collect(root, to, event.type, false, 'on' + prefix + 'Enter', from).reverse(),
      synthetic(event, prefix.toLowerCase() + 'enter', to, from ?? view)
    )
}
function emit(root: Root, target: Node, event: Event, prop: string, type: string, data?: string) {
  const calls = [
    ...collect(root, target, event.type, true, prop),
    ...collect(root, target, event.type, false, prop),
  ]
  if (!calls.length) return
  const e = synthetic(event, type, target)
  if (data !== undefined) e.data = data
  invoke(calls, e)
}
function select(root: Root, event: Event, target: HTMLInputElement) {
  if (!target || roots.get(target) !== root) return
  if (event.type === 'focusout' || event.type === 'focusin') {
    root.selection = undefined
    root.mouseDown = false
    return
  }
  if (event.type === 'mousedown') {
    root.mouseDown = true
    return
  }
  if (/^(mouseup|dragend|contextmenu)$/.test(event.type)) root.mouseDown = false
  if (root.mouseDown || target.ownerDocument.activeElement !== target) return
  const range = target.ownerDocument.getSelection()
  const selection =
    target.selectionStart != null
      ? target.selectionStart + ':' + target.selectionEnd
      : target.isContentEditable && range
        ? range.anchorOffset + ':' + range.focusOffset
        : null
  if (selection === null || selection === root.selection) return
  root.selection = selection
  emit(root, target, event, 'onSelect', 'select')
}
function insertedText(previous: string, value: string) {
  let start = 0,
    end = 0
  const limit = Math.min(previous.length, value.length)
  while (start < limit && previous[start] === value[start]) start++
  while (end < limit - start && previous.at(-1 - end) === value.at(-1 - end)) end++
  return value.slice(start, value.length - end)
}
function beforeInput(root: Root, event: Event) {
  const target = event.target as HTMLInputElement
  const doc = target.ownerDocument
  const view = doc?.defaultView
  const native = !!view?.TextEvent
  const composing = !!view?.CompositionEvent
  const fallback = !composing || !!(doc as any)?.documentMode
  const k = event as KeyboardEvent
  const name = event.type
  let data = (event as InputEvent).data
  // Without reliable composition data, measure the insertion between the
  // initial IME keydown and the key or focus change that commits the edit.
  if (fallback && (composing ? name === 'compositionstart' : name === 'keydown' && k.keyCode === 229)) {
    root.composition ??= { target, text: target.value ?? target.textContent ?? '' }
    return
  }
  if (fallback && root.composition?.target === target) {
    const ended = composing
      ? name === 'compositionend'
      : (name === 'keydown' && k.keyCode !== 229) ||
        (name === 'keyup' && [9, 13, 27, 32].includes(k.keyCode)) ||
        name === 'keypress' ||
        name === 'mousedown' ||
        name === 'focusout'
    if (!ended) return
    data = insertedText(root.composition.text, target.value ?? target.textContent ?? '')
    root.composition = undefined
  } else if (name === 'keypress') {
    if (!k.which || (native && k.which !== 32) || k.metaKey || k.ctrlKey !== k.altKey) return
    if (k.which === 32) root.space = true
    const text = (k as any).char
    data = text?.length > 1 ? text : String.fromCharCode(k.which)
  } else if (name === 'textInput') {
    if (!native || (data === ' ' && root.space)) return
  } else if (name === 'compositionend') {
    if (fallback) return
    data = (event as CustomEvent).detail?.data ?? (native ? null : data)
  } else if (name !== 'beforeinput') return
  if (data) emit(root, target, event, 'onBeforeInput', 'beforeinput', data)
}
// An unhydrated range has no listeners yet. An enclosing root must not
// interpret a click in that range as a click on its own host.
const dehydrated = new WeakSet<Node>()
export function blockEvents(nodes: ChildNode[]) {
  const elements = nodes.filter(n => n.nodeType === 1)
  for (const node of elements) dehydrated.add(node)
  return () => {
    for (const node of elements) dehydrated.delete(node)
    elements.length = 0
  }
}
function dispatch(root: Root, event: Event, capture: boolean) {
  const name = event.type
  if ((name === 'load' || name === 'error') && mountingImages.has(event.target as Node)) return
  if (name === 'keypress' && !charCode(event as KeyboardEvent)) {
    if (!capture) beforeInput(root, event)
    return
  }
  if (name === 'click' && (event as MouseEvent).button === 2) return
  const target = event.target as Node
  if (!roots.has(target))
    for (let node: Node | null = target; node; node = node.parentNode) if (dehydrated.has(node)) return
  const polyfill = name.startsWith('composition')
  if (polyfill && capture) return
  const calls = collect(root, target, name, capture)
  const sequence = actionSequence
  if (polyfill) calls.unshift(...collect(root, target, name, true))
  if (calls.length)
    invoke(calls, synthetic(event, name === 'focusin' ? 'focus' : name === 'focusout' ? 'blur' : name))
  if (capture) return
  // A bubbling onSubmit, including one on an ancestor, can cancel the action.
  if (name === 'submit' && roots.get(target) === root)
    submissions.get(target)?.(event as SubmitEvent, sequence !== actionSequence)
  if (/^(mouse|pointer)(over|out)$/.test(name)) enterLeave(root, event as MouseEvent)
  if (aliases.onBeforeInput.includes(name)) beforeInput(root, event)
  if (aliases.onSelect.includes(name)) select(root, event, target as HTMLInputElement)
  if (
    roots.get(target) === root &&
    (name === 'click' || name === 'input' || name === 'change') &&
    changed(event)
  ) {
    emit(root, target, event, 'onChange', 'change')
  }
}
// Detached template clones use native listeners. Share one listener across
// clones and change just its callback at commit, preserving synthetic events.
const nativeClick = Symbol('rebit.nativeClick')
type ClickTarget = HTMLElement & { [nativeClick]?: Pick<Binding, 'fn'> }
function dispatchClick(this: ClickTarget, event: Event) {
  const binding = this[nativeClick]
  if (binding) invoke([[this, binding]], synthetic(event, 'click'))
}
function setClick(el: ClickTarget, fn: unknown) {
  const binding = el[nativeClick]
  if (typeof fn !== 'function') {
    if (binding) {
      el.removeEventListener('click', dispatchClick)
      el[nativeClick] = undefined
    }
  } else if (binding) binding.fn = fn as Binding['fn']
  else {
    if (!el.onclick) el.onclick = enableBubbling
    el[nativeClick] = { fn: fn as Binding['fn'] }
    el.addEventListener('click', dispatchClick)
  }
}
export function releaseEvents(el: ClickTarget) {
  if (el[nativeClick]) setClick(el, undefined)
  if (el.onclick === enableBubbling) el.onclick = null
  if (el.localName === 'form') {
    const submit = submissions.get(el)
    if (submit) (el as HTMLFormElement).removeEventListener('submit', submit)
    submissions.delete(el)
  }
  const records = handlers.get(el)
  if (records) for (const binding of records.values()) binding.release?.()
  handlers.delete(el)
  const types = targetEvents[el.localName]
  if (types) for (const name of types) el.removeEventListener(name, bubbleAtTarget)
  if (el.localName === 'img') mountingImages.delete(el)
  roots.delete(el)
  portalParents.delete(el)
}
export function setEvent(el: ClickTarget, name: string, fn: any) {
  if (name === 'onClick' && !roots.has(el)) {
    const binding = el[nativeClick]
    if (binding && current) enqueue('insertion', () => {
      if (el[nativeClick] === binding) setClick(el, fn)
    })
    else setClick(el, fn)
    return
  }
  const records = handlers.get(el)
  if (records?.has(name) && current) {
    enqueue('insertion', () => {
      if (handlers.get(el) === records) applyEvent(el, name, fn)
    })
  } else applyEvent(el, name, fn)
}
function applyEvent(el: HTMLElement, name: string, fn: any) {
  let records = handlers.get(el)
  records?.get(name)?.release?.()
  records?.delete(name)
  if (typeof fn !== 'function') return
  // iOS Safari only bubbles taps from non-interactive nodes with a click listener.
  if (name === 'onClick' && !el.onclick) el.onclick = enableBubbling
  const capture = name.endsWith('Capture') && !name.endsWith('PointerCapture')
  const prop = capture ? name.slice(0, -7) : name
  const nativeName = prop.slice(2).toLowerCase()
  const custom =
    el.localName.includes('-') && (!/^on[A-Z]/.test(prop) || !('on' + nativeName in el)) && !aliases[prop]
  const events = aliases[prop] ?? [custom ? prop.slice(2) : nativeName]
  const root = roots.get(el)
  const binding: Binding = { root, prop, capture, fn, events }
  if (root && !custom) for (const type of events) listen(root, type)
  else {
    const handler = (event: Event) => {
      if (custom) fn(event)
      else if (prop !== 'onChange' || changed(event))
        invoke([[el, binding]], synthetic(event, prop === 'onChange' ? 'change' : event.type))
    }
    for (const type of events) el.addEventListener(type, handler, capture)
    binding.release = () => {
      for (const type of events) el.removeEventListener(type, handler, capture)
    }
  }
  if (!records) handlers.set(el, (records = new Map()))
  records.set(name, binding)
}

export function enableBubbling() {}
