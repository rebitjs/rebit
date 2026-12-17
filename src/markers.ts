// Empty results and range ends need a stable insertion point even when the
// next sibling is itself removed or moved. Keep them out of the visible DOM.
// Only a marker stores its successor. Ordinary siblings still use the DOM.
type Link = { parent?: Node; next: Node | null }
const links = new WeakMap<Node, Link>()
const previous = new WeakMap<Node, Node>()
const trailing = new WeakMap<Node, Node>()

export function isMarker(node: Node) {
  return links.has(node)
}
export function virtualize(node: Node) {
  links.set(node, { next: null })
}
export function marker(parent: Node) {
  const node = (parent.ownerDocument ?? (parent as Document)).createTextNode('')
  links.set(node, { next: null })
  return node
}
// Materialize a previously virtual host node at its current logical position.
// This covers suppressed hydration text and uncommitted concurrent mounts.
export function revealNode(node: Node) {
  const link = links.get(node)
  if (!link?.parent) return
  const { parent, next } = link
  unlink(node, link)
  links.delete(node)
  place(parent, node, next)
}
function predecessor(parent: Node, next: Node | null) {
  return next ? previous.get(next) : trailing.get(parent)
}
function connect(parent: Node, before: Node | undefined, next: Node | null) {
  const map = next ? previous : trailing
  if (before) {
    map.set(next ?? parent, before)
    links.get(before)!.next = next
  } else map.delete(next ?? parent)
}
export function nextSibling(node: Node) {
  const link = links.get(node)
  if (link) return link.next
  const parent = node.parentNode
  let next: Node | null = node.nextSibling
  if (parent) {
    let prev = predecessor(parent, next)
    while (prev) {
      next = prev
      prev = previous.get(prev)
    }
  }
  return next
}
function unlink(node: Node, link?: Link) {
  const parent = link ? link.parent : node.parentNode
  if (!parent) return
  const prev = previous.get(node)
  if (prev) previous.delete(node)
  if (link) {
    connect(parent, prev, link.next)
    link.parent = undefined
    link.next = null
  } else if (prev) connect(parent, prev, nextSibling(node))
}
export function remove(node: ChildNode) {
  const link = links.get(node)
  unlink(node, link)
  if (!link) node.remove()
}
export function place(parent: Node, node: Node, before: Node | null) {
  if (node === before) return
  const link = links.get(node)
  unlink(node, link)
  const prev = predecessor(parent, before)
  if (prev) connect(parent, prev, node)
  if (link) {
    link.parent = parent
    connect(parent, node, before)
  } else {
    if (prev) connect(parent, undefined, before)
    let marker
    while (before && (marker = links.get(before))) before = marker.next
    if (before) parent.insertBefore(node, before)
    else parent.appendChild(node)
  }
}
