import { renderer } from './exotic.js'
import { Cell, compare, isSignal, setProp, shallowEqual, text, textProp } from './runtime.js'
import { scheduledRender } from './scheduler.js'
import { current, committing, isCommitted, stageMutation } from './lifecycle.js'
import { jsx, type Key, type VNode } from './jsx-runtime.js'

type Shape = [tag: string, attrs: [string, string | number, boolean?][], children: (Shape | string | number)[]]
type Slot = { path: number[], name: string, index: number, container?: boolean, ignoresEvent?: boolean, literal?: boolean }
type Connect = (slot: string, node: Node | undefined, name: string, value: unknown, old: unknown,
  parent: Node | null, region: boolean, index: number) => void
const targets = Symbol('rebit.slots')
type Clone = HTMLElement & { [targets]?: Node[] }
const region = (value: unknown) => value !== null && typeof value === 'object' && !isSignal(value)

// Keep the declaration's identity and name. The renderer already gives
// pending state, tracked reads and ref changes priority over this check.
export function memoize(component: Function, equal = shallowEqual, prop?: string) {
  Object.defineProperty(component, compare, { value: equal, configurable: true })
  if (prop) Object.defineProperty(component, textProp, { value: prop, configurable: true })
}

// Opt-in bubbling click delegation. The document listener never captures a
// root or a handler. Each cloned element owns its current handler.
const click = Symbol('rebit.click')
const action = Symbol('rebit.action')
type ClickTarget = HTMLElement & { [click]?: (event: MouseEvent) => void, [action]?: () => void }
const documents = new WeakSet<Document>()
function dispatchClick(event: MouseEvent) {
  for (const target of event.composedPath()) {
    const node = target as ClickTarget
    // Only the compiler can prove an arrow ignores the event. Function.length
    // alone misses default parameters and reads through arguments.
    if (node[action]) {
      if (!(node as HTMLButtonElement).disabled) node[action]()
      if (event.cancelBubble) return
      continue
    }
    const handler = node[click]
    if (!handler || (node as HTMLButtonElement).disabled) continue
    const previous = Object.getOwnPropertyDescriptor(event, 'currentTarget')
    Object.defineProperty(event, 'currentTarget', { configurable: true, value: node })
    try { handler.call(node, event) }
    finally {
      if (previous) Object.defineProperty(event, 'currentTarget', previous)
      else Reflect.deleteProperty(event, 'currentTarget')
    }
    if (event.cancelBubble) return
  }
}
function listen(doc: Document) {
  if (!documents.has(doc)) {
    doc.addEventListener('click', dispatchClick)
    documents.add(doc)
  }
}
function setClick(node: ClickTarget, handler: unknown, ignoresEvent?: boolean) {
  listen(node.ownerDocument)
  if (ignoresEvent) node[action] = handler as () => void
  else node[click] = handler as ClickTarget[typeof click]
}

// Shared by the compiler's leaf initializers. A repeated cell already
// attached elsewhere gets a normal tracked binding for the additional slot.
const initial = {
  literal: (value: unknown) => typeof value === 'string' || typeof value === 'number',
  leaf: (value: unknown) => value === null || typeof value !== 'object' || value instanceof Cell,
  action(node: ClickTarget, handler: () => void) { node[action] = handler },
  bind(root: HTMLElement, index: number, node: HTMLElement, name: string, value: unknown,
    slot: string, connect: Connect) {
    if (value instanceof Cell) {
      if (value.attach(root, index, node, name, !name)) return
      const target = name ? node : node.appendChild(node.ownerDocument.createTextNode(''))
      connect(slot, target, name, value, undefined, null, false, -1)
    } else if (!name) node.textContent = text(value)
    else if (value !== undefined) setProp(node, name, value, undefined)
  },
}
type Resolver = (node: Node, values: unknown[], ops: typeof initial, connect: Connect) => Node[] | null

type Mapper = (item: unknown, index: number) => VNode
class Projection {
  memo = false
  constructor(readonly items: unknown[], readonly mapper: Mapper) {}
}

// Each hoisted mapper identifies one site. Snapshot during render so getters
// run in order and in-place edits cannot change the prior render's values.
export function project(mapper: Mapper) {
  return (source: unknown[]) => {
    const map = source.map
    if (map !== Array.prototype.map || !Array.isArray(source) ||
        Object.getPrototypeOf(source) !== Array.prototype || Object.hasOwn(source, 'constructor'))
      return map.call(source, mapper)
    const items = Array.prototype.slice.call(source)
    for (let i=0; i<items.length; i++) if (!(i in items)) return items.map(mapper)
    return new Projection(items, mapper)
  }
}

// Construct a detached prototype once per site. No HTML parser, string
// interpolation or per-render reconstruction of the static tree is needed.
export function template(shape: Shape, resolve?: Resolver | null, delegateClicks = false) {
  let prototype: HTMLElement | undefined
  const slots: Slot[] = []
  let hasActions = false
  const keyIndex = shape[1].find(([name]) => name === 'key')?.[1] as number | undefined
  const singleChild = shape[1].every(([name, value]) => name === 'key' || typeof value === 'string') &&
    shape[2].length === 1 && typeof shape[2][0] === 'number'

  function locate(root: Node, { path }: Slot) {
    let node = root
    for (const i of path) {
      node = node.firstChild!
      for (let j = 0; j < i; j++) node = node.nextSibling!
    }
    return node
  }

  function build(doc: Document, [tag, attrs, children]: Shape, path: number[]): HTMLElement {
    const el = doc.createElement(tag)
    for (const [name, value, ignoresEvent] of attrs) {
      if (name === 'key') continue
      if (ignoresEvent) hasActions = true
      if (typeof value === 'string') setProp(el, name, value, undefined)
      else slots.push({ path, name, index: value, ignoresEvent,
        literal: name.startsWith('data-') || name.startsWith('aria-') })
    }
    children.forEach((child, i) => {
      if (typeof child === 'number') {
        if (children.length === 1 && !singleChild) {
          slots.push({ path, name: '', index: child, container: true })
        } else {
          slots.push({ path: [...path, i], name: '', index: child })
          el.appendChild(doc.createTextNode(''))
        }
      } else if (typeof child === 'string') {
        el.appendChild(doc.createTextNode(child))
      } else {
        el.appendChild(build(doc, child, [...path, i]))
      }
    })
    return el
  }

  // Resolve the document and install delegated actions once for a run.
  // The returned tree is pristine. Never clone a patched, live instance.
  function prepare(parent: Node) {
    const doc = parent.ownerDocument ?? document
    prototype ??= build(doc, shape, [])
    if (hasActions) listen(doc)
    return prototype.ownerDocument === doc ? prototype : doc.importNode(prototype, true)
  }

  // Server rendering and adoption need the same logical host tree. Rebuild
  // it from the compiler blueprint without cloning a detached DOM prototype.
  function unpack(values:unknown[], [tag,attrs,children]: Shape = shape): VNode {
    const props = Object.fromEntries(attrs.map(([name,value])=>[name,typeof value==='number' ? values[value] : value]))
    const items = children.map(child=>{
      if (Array.isArray(child)) return unpack(values,child)
      const value = typeof child==='number' ? values[child] : child
      return value instanceof Projection ? value.items.map(value.mapper) : value
    })
    if (items.length) props.children = items.length===1 ? items[0] : items
    return jsx(tag,props)
  }
  const type = {
    unpack,
    prepare,
    clone(parent: Node) { return prepare(parent).cloneNode(true) as Clone },
    initialize(root: Clone, values: unknown[], connect: Connect): void {
      const nodes = resolve?.(root, values, initial, connect)
      if (nodes !== null) type.patch(root, values, undefined, connect, nodes)
    },
    patch(root: Clone, values: unknown[], prev: unknown[] | undefined, connect: Connect, nodes?: Node[]) {
      const staged = !!prev && scheduledRender() && !committing && isCommitted(root)
      nodes ??= root[targets]
      for (let i=0; i<slots.length; i++) {
        const slot = slots[i]
        const {index, name} = slot
        let value = values[index]
        const old = prev?.[index]
        if (Object.is(value, old)) continue
        let node = singleChild ? root.lastChild! : nodes ? nodes[i] : locate(root, slot)
        if (!prev) {
          if (value !== null && typeof value !== 'object') {
            if (slot.literal) (node as HTMLElement).setAttribute(name, String(value))
            else if (delegateClicks && name === 'onClick') setClick(node as HTMLElement, value, slot.ignoresEvent)
            else if (name) setProp(node as HTMLElement, name, value, undefined)
            else if (slot.container) node.textContent = text(value)
            else (node as Text).data = text(value)
            continue
          }
          if (value instanceof Cell && value.attach(root, index, node, name, slot.container)) continue
        } else if (old instanceof Cell) {
          if (staged) stageMutation(() => old.detach(root, index))
          else old.detach(root, index)
        }
        const tree = !name && region(value)
        const wasTree = !name && region(old)
        // A sole child owns its container. Only mixed siblings need an
        // anchor. Restore a text target when switching back to a scalar.
        const owner = singleChild ? root : slot.container ? node : null
        if (owner && !tree) {
          if (!wasTree && owner.lastChild) node = owner.lastChild
          else {
            node = owner.ownerDocument!.createTextNode('')
            if (staged) stageMutation(() => owner.appendChild(node))
            else owner.appendChild(node)
          }
        }
        if (value instanceof Projection) {
          const { items, mapper } = value
          if (old instanceof Projection && old.memo && mapper === old.mapper && items.length === old.items.length) {
            value.memo = true
            for (let j = 0; j < items.length; j++) {
              if (!Object.is(items[j], old.items[j]))
                connect(String(i), node, '', mapper(items[j], j), undefined, owner ?? node.parentNode, true, j)
            }
            continue
          }
          const children = items.map(mapper)
          value.memo = !!children.length && renderer(children[0].type)[compare] === shallowEqual
          value = children
        }
        if (tree && owner) {
          if (!wasTree && owner.lastChild) {
            const previous = owner.lastChild
            if (staged) stageMutation(() => previous.remove())
            else previous.remove()
          }
          connect(String(i), undefined, '', value, old, owner, true, -1)
          continue
        }
        // Only structural inserts shift paths. Capture anchors before the
        // first one, leaving purely scalar templates free of per-clone arrays.
        if (tree && !root[targets])
          nodes = root[targets] = nodes ?? slots.map(slot => locate(root, slot))
        if (staged && !tree && !wasTree && !isSignal(value) && !isSignal(old)) {
          stageMutation(() => {
            if (delegateClicks && name === 'onClick') setClick(node as HTMLElement, value, slot.ignoresEvent)
            else if (name) setProp(node as HTMLElement, name, value, old)
            else (node as Text).data = text(value)
          })
          continue
        }
        if (delegateClicks && name === 'onClick') {
          // A signal-valued handler uses the ordinary tracked event binding.
          if (isSignal(value)) {
            setClick(node as HTMLElement, undefined)
            connect(String(i), node, name, value, isSignal(old) ? old : undefined, null, false, -1)
          } else {
            if (isSignal(old)) connect(String(i), node, name, undefined, old, null, false, -1)
            setClick(node as HTMLElement, value, slot.ignoresEvent)
          }
        } else if (tree || wasTree || isSignal(value) || isSignal(old)) {
          connect(String(i), node, name, value, old, tree || wasTree ? node.parentNode : null, tree, -1)
        } else if (name) {
          setProp(node as HTMLElement, name, value, old)
        } else {
          ;(node as Text).data = text(value)
        }
      }
    },
  }
  return (props: unknown[]) => {
    if (current?.root.server || current?.root.hydratable || current?.visibility || current?.view) return unpack(props)
    const key = keyIndex === undefined ? undefined : props[keyIndex] as Key
    return { type, props, key: key == null ? '' : '$' + key }
  }
}
