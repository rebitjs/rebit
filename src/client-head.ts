import { development } from './development.js'
import { currentPortal } from './events.js'
import { current, enqueue } from './lifecycle.js'
import { hidden, observe } from './visibility.js'
import { attributeName, attributeValue, validName, setProp } from './props.js'
import { hoist, inheritHint, type Resource } from './head.js'
import { virtualize } from './markers.js'
import type { Props } from './jsx-runtime.js'

type Target = Element | ShadowRoot
const managed = new WeakMap<
  Node,
  { parent: Target; nested: boolean; stylesheet?: boolean; link?: string; stop?: () => void }
>()
const initialHeads = new WeakSet<Element>()
const singleton = new WeakSet<Node>()
const liveSingletons = new WeakMap<Node, WeakMap<Props, typeof current>>()
const singletonProps = new WeakMap<Node, Props>()
const owned = new WeakSet<Node>()
const persistent = new WeakSet<Node>()

export function isHeadNode(node: Node) {
  return managed.has(node) || singleton.has(node)
}
function existing(parent: Target | Document, resource: Resource) {
  const { tag, props: p, key } = resource
  if (key?.startsWith('style:')) {
    for (const el of parent.querySelectorAll('link[rel="stylesheet"],style[data-href]'))
      if (
        (p.href && el.getAttribute('href') === p.href) ||
        el
          .getAttribute('data-href')
          ?.split(/\s+/)
          .includes(p['data-href'] ?? p.href)
      )
        return el
  }
  for (const el of parent.querySelectorAll(tag)) {
    if (!key && owned.has(el)) continue
    if (tag === 'script' && (el.getAttribute('src') !== p.src || !el.hasAttribute('async'))) continue
    if (
      tag === 'link' &&
      [
        'rel',
        'href',
        'as',
        'imageSrcSet',
        'imageSizes',
        ...(p.rel === 'preconnect' ? ['crossOrigin'] : []),
      ].some(name => el.getAttribute(name) !== (p[name] ?? null))
    )
      continue
    if (
      tag === 'meta' &&
      ['name', 'property', 'content', 'httpEquiv', 'charSet'].some(
        name => el.getAttribute(attributeName(name)) !== (p[name] ?? null)
      )
    )
      continue
    if (tag === 'style') continue
    return el
  }
}
function create(parent: Target, resource: Resource) {
  const el = parent.ownerDocument.createElement(resource.tag)
  for (const [name, value] of Object.entries(resource.props)) {
    if (
      name === 'children' ||
      name === 'ref' ||
      name === 'key' ||
      name === 'dangerouslySetInnerHTML' ||
      /^on/i.test(name)
    )
      continue
    const text = attributeValue(name, value, resource.tag)
    if (text != null && validName(attributeName(name))) el.setAttribute(attributeName(name), text)
  }
  return el
}

function placeAsset(parent: Target, node: Element) {
  const precedence = node.getAttribute('data-precedence')
  if (precedence == null) return parent.appendChild(node)
  let after: Element | undefined
  for (const item of parent.querySelectorAll(
    'link[rel="stylesheet"][data-precedence],style[data-precedence]'
  )) {
    if (
      after?.getAttribute('data-precedence') === precedence &&
      item.getAttribute('data-precedence') !== precedence
    )
      break
    after = item
  }
  parent.insertBefore(node, after ? after.nextSibling : parent.firstChild)
}

export function insertHint(resource: Resource) {
  const root = current?.root
  if (root?.server) return root.resource?.(resource)
  const doc =
    current?.container?.ownerDocument ??
    (current?.container?.nodeType === 9 ? (current.container as Document) : globalThis.document)
  const parent = doc?.head
  if (!parent || existing(doc, resource)) return
  const p = resource.props
  if ((p.rel === 'preload' && (p.as === 'style' || p.as === 'script')) || p.rel === 'modulepreload') {
    const tag = p.as === 'style' ? 'link' : 'script'
    if (
      existing(doc, { tag, props: tag === 'script' ? { src: p.href } : { href: p.href, rel: 'stylesheet' } })
    )
      return
  }
  const el = create(parent, resource)
  if (p.rel === 'preload' && p.as === 'style') track(el)
  persistent.add(el)
  placeAsset(parent, el)
}

export function prepareDocument(node: Node) {
  if (node.nodeType !== 9 && !/^(html|head|body)$/.test((node as Element).localName)) return false
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 10 || persistent.has(child)) continue
    if (child.nodeType === 1) {
      const el = child as Element
      if (prepareDocument(el)) continue
      if (el.matches('script,style,link[rel="stylesheet"]')) continue
    }
    child.remove()
  }
  return true
}

export function specialElement(doc: Document, parent: Node, tag: string, props: Props, hydrating: boolean) {
  // A sibling may suspend before we reach the document. Build the
  // abandoned singletons in an inert document, away from the fallback.
  if (tag === 'html' && current?.visibility?.blocked) doc = doc.implementation.createHTMLDocument()
  const match =
    tag === 'html' ? doc.documentElement : tag === 'head' ? doc.head : tag === 'body' ? doc.body : null
  if (match) {
    if (development && singletonProps.has(match) && !hydrating) {
      const prior = singletonProps.get(match)!
      enqueue('layout', () => {
        const live = liveSingletons.get(match)
        if (singletonProps.get(match) !== props || !live?.has(prior) || hidden(live.get(prior)?.visibility)) return
        // Suspense temporarily shares document singletons between its
        // primary tree and its fallback. Only one branch is visible.
        const previous = live.get(prior)
        const next = live.get(props)
        if ((previous !== next && previous?.parent &&
            previous.parent === next?.parent && (previous.suspend || next.suspend))) return
        console.error('You are mounting a new ' + tag + ' component when a previous one has not first unmounted. It is an error to render more than one ' +
          tag + ' component at a time and attributes and children of these components will likely fail in unpredictable ways. Please only render a single instance of <' +
          tag + '> and if you need to mount a new one, ensure any previous ones have unmounted first.\n    at ' + tag)
      })
    }
    if (tag === 'head' && !singleton.has(match) && (!hydrating || props.children != null)) {
      initialHeads.add(match)
      queueMicrotask(() => initialHeads.delete(match))
    }
    if (!hydrating) for (const attr of Array.from(match.attributes)) match.removeAttribute(attr.name)
    singleton.add(match)
    return match
  }
  if (!/^(title|meta|script|link|style)$/.test(tag) || !doc.head) return
  const resource = hoist(tag, props)
  if (!resource) return
  const root = (currentPortal()?.target ?? parent).getRootNode()
  const target =
    resource.key?.startsWith('style:') && (root as ShadowRoot).host ? (root as ShadowRoot) : doc.head
  const node =
    ((!resource.key && hydrating ? existing(doc, resource) : null) as HTMLElement | null) ??
    doc.createElement(tag)
  owned.add(node)
  managed.set(node, { parent: target, nested: parent !== current?.visibility?.container })
  virtualize(node)
  return node
}
export function updateHead(node: HTMLElement, props: Props) {
  if (singleton.has(node)) {
    if (development) {
      let live = liveSingletons.get(node)
      if (!live) liveSingletons.set(node, live = new WeakMap())
      live.set(props, current)
    }
    singletonProps.set(node, props)
    return
  }
  const record = managed.get(node)
  if (!record) return
  const { parent } = record
  const asset = hoist(node.localName, props)
  if (node.localName === 'link') {
    const stylesheet = !!asset?.key?.startsWith('style:')
    const link = development ? '<link rel="' + props.rel + '" href="' + props.href + '"' +
      (stylesheet ? ' precedence="' + props.precedence + '"' : Object.keys(props).length > 2 ? ' ...' : '') + ' />' : undefined
    if (record.stylesheet !== undefined && record.stylesheet !== stylesheet) {
      const problem = stylesheet
        ? 'Expected <link> not to update to be updated to a stylesheet with precedence.'
        : 'Expected stylesheet with precedence to not be updated to a different kind of <link>.'
      throw Error(
        problem +
          ' Check the `rel`, `href`, and `precedence` props of this component. Alternatively, check whether two different <link> components render in the same slot or share the same key.' +
          (development ? '\n\n  - ' + record.link + '\n  + ' + link : '')
      )
    }
    if (development) record.link = link
    record.stylesheet = stylesheet
  }
  if (!asset) return
  if (asset.key) {
    const found = existing(asset.tag === 'script' ? node.ownerDocument : parent, asset)
    if (found) {
      const loading = (found as any).__rebitLoading
      if (loading && current?.root.hydrating && current.root.hydration && !loading.settled)
        current.root.hydration.interrupted ??= { cause: loading }
      return
    }
    const preload = Array.from(parent.querySelectorAll('link[rel="preload"],link[rel="modulepreload"]')).find(
      el => el.getAttribute('href') === (props.href ?? props.src)
    )
    const init = preload && {
      crossOrigin: preload.getAttribute('crossorigin'),
      integrity: preload.getAttribute('integrity'),
      referrerPolicy: preload.getAttribute('referrerpolicy'),
    }
    if (asset.tag === 'link') {
      if (!preload) preloadStyle(node.ownerDocument, props)
      const owner = current
      enqueue('insertion', () => {
        if (managed.has(node) && !owner?.failedRender) placeStyle(parent, inheritHint(asset, init))
      })
      return
    }
    const place = () => {
      if (!managed.has(node) || existing(parent, asset)) return
      const el = create(parent, inheritHint(asset, init))
      el.textContent = node.textContent
      persistent.add(el)
      placeAsset(parent, el)
    }
    if (asset.tag === 'style') enqueue('insertion', place)
    else place()
    return
  }
  const visibility = current?.visibility
  const nested = record.nested
  const display = () => {
    if (hidden(visibility)) {
      node.remove()
      node.style.display = 'none'
    } else if (!node.parentNode) {
      if (node.style.display === 'none') {
        node.style.display = ''
        if (nested && !node.style.cssText) node.removeAttribute('style')
      }
      if (node.localName === 'title') parent.insertBefore(node, parent.querySelector('title'))
      else parent.appendChild(node)
    }
  }
  if (!record.stop && visibility) record.stop = observe(visibility, display)
  display()
}
export function releaseHead(node: HTMLElement, previous: Props) {
  // A new document branch may have taken ownership before the old
  // branch is released. Only the current owner can clear its attributes.
  if (development && singleton.has(node)) liveSingletons.get(node)?.delete(previous)
  if (singleton.has(node) && singletonProps.get(node) !== previous) return false
  const record = managed.get(node)
  if (record) {
    record.stop?.()
    node.remove()
    managed.delete(node)
    owned.delete(node)
  }
  const props = singletonProps.get(node)
  if (props) {
    singletonProps.delete(node)
    for (const key in props) {
      if (key === 'children' || key === 'ref' || key.startsWith('on')) continue
      setProp(node, key, undefined, props[key])
    }
    if (!node.style.length) node.removeAttribute('style')
  }
}
export function isSingleton(node: Node) {
  return singleton.has(node)
}
export function isPersistent(node: Node) {
  return (
    persistent.has(node) ||
    (node.nodeType === 1 &&
      (node as Element).matches(
        'script[async],style[data-precedence],link[rel="stylesheet"],link[rel="preload"],link[rel="modulepreload"],link[rel="preconnect"],link[rel="dns-prefetch"]'
      ))
  )
}

// A preload can outlive a transition that requested it. Keep the network
// state on the actual resource, and subscriptions local to each commit.
type Listener = () => void
const loading = new WeakMap<Element, Set<Listener>>()
function track(el: Element) {
  const waiters = new Set<Listener>()
  loading.set(el, waiters)
  const settle = () => {
    el.removeEventListener('load', settle)
    el.removeEventListener('error', settle)
    loading.delete(el)
    for (const resolve of waiters) resolve()
    waiters.clear()
  }
  el.addEventListener('load', settle)
  el.addEventListener('error', settle)
}
function preloadStyle(doc: Document, props: Props) {
  const hint: Resource = {
    tag: 'link',
    props: {
      rel: 'preload',
      as: 'style',
      href: props.href,
      crossOrigin: props.crossOrigin,
      integrity: props.integrity,
      media: props.media,
    },
  }
  const found = existing(doc.head, hint)
  if (found) return found
  const el = create(doc.head, hint)
  track(el)
  if (initialHeads.has(doc.head)) loading.get(el)?.add(() => el.remove())
  persistent.add(el)
  doc.head.appendChild(el)
  return el
}
function placeStyle(parent: Target, resource: Resource) {
  const sheet = existing(parent, resource)
  if (sheet) return sheet
  const el = create(parent, resource)
  track(el)
  persistent.add(el)
  placeAsset(parent, el)
  return el
}
export function waitForStyles(container: Node, children: any, commit: Listener, deadline = true) {
  const doc = container.ownerDocument ?? (container as Document)
  if (!doc.head) return
  const root = container.getRootNode()
  const target = (root as ShadowRoot).host ? (root as ShadowRoot) : doc.head
  const sheets = new Map<string, Resource>()
  function collect(v: any) {
    if (!v || typeof v !== 'object') return
    if (Array.isArray(v)) return v.forEach(collect)
    if (v.type === 'link') {
      const asset = hoist('link', v.props)
      if (
        asset?.key &&
        (!asset.props.media || doc.defaultView?.matchMedia?.(asset.props.media)?.matches !== false)
      )
        sheets.set(asset.key, asset)
    } else if (v.type !== 'svg' && v.type !== 'noscript' && v.$$typeof !== Symbol.for('react.portal'))
      collect(v.props?.children)
  }
  collect(children)
  if (!sheets.size) return
  const subscriptions = new Map<Set<Listener>, Listener>()
  const preloads = new Set<Set<Listener>>()
  const styles = new Set<Set<Listener>>()
  const missing: Resource[] = []
  for (const sheet of sheets.values()) {
    const found = existing(target, sheet)
    if (found) {
      const wait = loading.get(found)
      if (wait) styles.add(wait)
    } else {
      const preload = preloadStyle(doc, sheet.props)
      const wait = loading.get(preload)
      if (wait) {
        preloads.add(wait)
        missing.push(sheet)
      }
    }
  }
  if (!preloads.size && !styles.size) return
  const cancel = () => {
    clearTimeout(timer)
    for (const [set, listener] of subscriptions) set.delete(listener)
    subscriptions.clear()
  }
  const done = () => {
    cancel()
    commit()
  }
  const timer = deadline ? setTimeout(done, 60000) : undefined
  function waitForAll(pending: Set<Set<Listener>>, next: Listener) {
    if (!pending.size) return next()
    for (const set of pending) {
      const settled = () => {
        pending.delete(set)
        subscriptions.delete(set)
        if (!pending.size) next()
      }
      subscriptions.set(set, settled)
      set.add(settled)
    }
  }
  waitForAll(preloads, () => {
    for (const sheet of missing) {
      const wait = loading.get(placeStyle(target, sheet))
      if (wait) styles.add(wait)
    }
    waitForAll(styles, done)
  })
  return cancel
}
