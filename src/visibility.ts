import { current, scope, slot, afterRender } from './lifecycle.js'
import type { Child } from './jsx-runtime.js'

type Listener = () => void
export interface Visibility {
  parent?: Visibility
  container?: Node
  hidden: boolean
  blocked?: boolean
  replaying?: boolean
  listeners: Set<Listener>
}

export function Activity({ mode = 'visible', children }: { mode?: 'hidden' | 'visible'; children?: Child }) {
  const s = scope()
  const boundary = (s.visibility = slot<Visibility>(() => ({
    parent: s.parent?.visibility,
    container: s.container,
    hidden: mode === 'hidden',
    listeners: new Set(),
  })))
  setVisibility(boundary, mode === 'hidden')
  return children
}
export function setVisibility(boundary: Visibility, hide: boolean) {
  if (boundary.hidden !== hide) {
    boundary.hidden = hide
    const notify = () => {
      for (const change of boundary.listeners) change()
    }
    // Disconnect layout effects before doing work on the hidden tree.
    if (boundary.hidden) notify()
    else afterRender('insertion', notify)
  }
}
export function hidden(boundary?: Visibility) {
  while (boundary) {
    if (boundary.hidden) return true
    boundary = boundary.parent
  }
  return false
}
export function observe(boundary: Visibility, change: Listener) {
  for (let b: Visibility | undefined = boundary; b; b = b.parent) b.listeners.add(change)
  return () => {
    for (let b: Visibility | undefined = boundary; b; b = b.parent) b.listeners.delete(change)
  }
}
export const portalTargets = new WeakSet<Node>()
const records = new WeakMap<Node, { release: Listener; change: Listener }>()

// Only the outermost host nodes and portal roots need display changes.
// Descendants keep their own styles and remain mounted while hidden.
export function observeHost(parent: Node, node: Node) {
  let boundary = current?.visibility
  while (boundary && parent !== boundary.container && !portalTargets.has(parent)) {
    const doc = parent.ownerDocument
    if (doc && doc === boundary.container && (parent === doc.body || parent === doc.head)) break
    boundary = boundary.parent
  }
  if (!boundary || records.has(node)) return
  const style = (node as HTMLElement).style
  // A new node created during a Suspense retry has never committed in a
  // hidden tree. Restore its original markup on reveal. A hidden Activity,
  // by contrast, commits its hidden DOM, including the style attribute.
  let removeStyle =
    style &&
    boundary.replaying &&
    boundary.hidden &&
    !hidden(boundary.parent) &&
    !(node as Element).hasAttribute('style')
  let previous: string | undefined
  const change = () => {
    if (hidden(boundary)) {
      if (style) {
        if (previous === undefined || style.display !== 'none') previous = style.display
        style.display = 'none'
      } else {
        if (previous === undefined || node.nodeValue) previous = node.nodeValue ?? ''
        node.nodeValue = ''
      }
    } else if (previous !== undefined) {
      if (style) {
        style.display = previous
        if (removeStyle && !style.length) (node as Element).removeAttribute('style')
        removeStyle = false
      } else node.nodeValue = previous
      previous = undefined
    }
  }
  records.set(node, { release: observe(boundary, change), change })
  change()
}
export function refreshHost(node: Node) {
  records.get(node)?.change()
}
export function releaseHost(node: Node) {
  records.get(node)?.release()
  records.delete(node)
}
