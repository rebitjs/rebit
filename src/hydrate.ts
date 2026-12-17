import { checkStylesheet } from './resource-warnings.js'
import { checkNesting, recordHost } from './nesting.js'
import { development, withStack } from './development.js'
import { HydrationDiff, clientTag, type Difference } from './hydration-diff.js'
import { isHeadNode, isPersistent, isSingleton, prepareDocument, specialElement } from './client-head.js'
import type { Props } from './jsx-runtime.js'
import { place, remove, isMarker, marker } from './markers.js'
import { registerHost, mountImage, blockEvents } from './events.js'
import { scheduleHydration, scheduleWork } from './scheduler.js'
import { flushUpdates } from './runtime.js'
import { current, enqueue, isThenable, type Owner, type Scope } from './lifecycle.js'

let diff: HydrationDiff | undefined
let pending: Map<Node, ChildNode[]> | undefined
let options: Owner | undefined
// Only immediate text children inherit suppression. Structural mismatches
// and nested elements still follow the normal recovery path.
const suppressedText = new WeakMap<Node, boolean>()
const boundaries = new WeakMap<ChildNode[], { end: ChildNode; replace: boolean; staged?: DocumentFragment }>()
function contentParent(node: Node) {
  if (node.nodeType === 9 || (node as Element).localName === 'html')
    return (node.ownerDocument ?? (node as Document)).body ?? node
  return node
}

type Start = Comment & { _reactRetry?: () => void; __rebitWaiting?: boolean }
// Network completion schedules hydration outside the parser's script task.
// act() also drains this queue so callers can observe the committed refs.
const retries = new Set<() => void>()
export function flushHydration() {
  for (const retry of retries) {
    retries.delete(retry)
    retry()
  }
}
export function queueRetry(retry: () => void) {
  retries.add(retry)
  if (retries.size === 1) {
    const schedule = (globalThis as any).setImmediate ?? setTimeout
    schedule(flushHydration)
  }
}
const deferred = new WeakMap<
  Scope,
  { start: Start; end: ChildNode; diff?: HydrationDiff; error?: { cause: unknown }; waiting?: boolean; unblock?: () => void }
>()
function report(root: Owner, cause: unknown, boundary: boolean) {
  const part = boundary ? 'from the nearest Suspense boundary' : 'the entire root'
  const error = new Error(
    'There was an error while hydrating but React was able to recover by instead client rendering ' +
      part +
      '.',
    { cause }
  )
  enqueue('layout', () => root.onRecoverableError?.(error, { componentStack: '' }))
}

// Suspended fragments belong to the server until it reveals their contents.
// A retry gets a fresh cursor limited to this one range. The surrounding
// root may have finished hydrating (or unmounted) by then.
export function enterBoundary(owner: Scope) {
  const parent = contentParent(owner.container!)
  if (pending && parent !== owner.container && !pending.has(parent)) prepare(parent)
  const saved = deferred.get(owner)
  let restore: (() => void) | undefined
  let outer = pending?.get(parent)
  let start: Start
  let end: ChildNode
  let region: ChildNode[]
  if (saved) {
    if (saved.waiting || saved.start.data === '$?' || saved.start.data === '$~') return true
    saved.unblock?.()
    deferred.delete(owner)
    ;({ start, end } = saved)
    if (!start.parentNode) return
    region = []
    for (let n = start.nextSibling; n && n !== end; n = n.nextSibling) region.push(n)
    region.reverse()
    const previousDiff = diff
    if (development) diff = saved.diff
    const previous = pending,
      original = options,
      hydrating = owner.root.hydrating
    options = owner.root
    options.hydrating = true
    pending = new Map()
    restore = () => {
      try {
        pending!.delete(parent)
        cleanPending()
      } finally {
        owner.root.hydrating = hydrating
        options = original
        if (development) diff = previousDiff
        pending = previous
      }
    }
  } else {
    start = outer?.at(-1) as Start
    if (!outer) return
    if (start?.nodeType !== 8 || !/^\$[!?~]?$/.test(start.data)) {
      if (development && diff && owner.name === 'Suspense')
        mismatch(false, 'Suspense', diff.mismatch(parent, owner.parent, 'Suspense',
          clientTag('Suspense', owner.debugProps), start ? [start] : []), true)
      return
    }
    let depth = 1,
      index = outer.length - 2
    for (; index >= 0; index--) {
      const node = outer[index]
      if (node.nodeType !== 8) continue
      if (node.nodeValue === '/$' && --depth === 0) break
      if (/^\$[!?~]?$/.test(node.nodeValue!)) depth++
    }
    if (index < 0) return
    region = outer.splice(index)
    region.pop()
    end = region.shift()!
    // A document-level boundary may render html, head and body. Claim
    // them as part of the shell before cleaning up its hydration cursors.
    if (start.data === '$' && owner.retry && parent === owner.container) {
      const tasks = (owner.root.boundaries ??= new Set())
      const entry = { start, end, diff, unblock: blockEvents(region) }
      deferred.set(owner, entry)
      const resume = () => {
        if (!tasks.delete(resume) || owner.disposed || deferred.get(owner) !== entry) return
        owner.retry!()
        flushUpdates()
      }
      tasks.add(resume)
      scheduleHydration(resume)
      ;(owner.disposers ??= []).push(() => {
        tasks.delete(resume)
        if (deferred.get(owner) !== entry) return
        deferred.delete(owner)
        entry.unblock()
        for (const node of region) node.remove()
        start.remove()
        end.remove()
      })
      return true
    }
    if (start.data === '$?' || start.data === '$~') {
      const unblock = blockEvents(region)
      deferred.set(owner, { start, end, diff, unblock })
      const doc = start.ownerDocument
      const retry = () => {
        if (owner.disposed || !deferred.has(owner)) return
        // React has received the segment but is waiting for its reveal
        // frame. DOMContentLoaded may precede the actual replacement.
        if (start.data === '$~') return
        if (start.data === '$?') {
          if (doc.readyState === 'loading' || start.__rebitWaiting) return
          start.data = '$!'
        }
        if (owner.retry) queueRetry(owner.retry)
      }
      start._reactRetry = retry
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', retry)
      else retry()
      ;(owner.disposers ??= []).push(() => {
        doc.removeEventListener('DOMContentLoaded', retry)
        if (owner.retry) retries.delete(owner.retry)
        delete start._reactRetry
        unblock()
        if (!deferred.delete(owner)) return
        while (start.nextSibling && start.nextSibling !== end) start.nextSibling.remove()
        start.remove()
        end.remove()
      })
      return true
    }
  }
  const root = owner.root
  const previousFrame = root.hydration
  const hydrating = root.hydrating
  const frame: NonNullable<Owner['hydration']> = {}
  root.hydration = frame
  const replace = !!saved?.error || start.nodeValue === '$!'
  const staged = replace ? start.ownerDocument.createDocumentFragment() : undefined
  let failure: Error | undefined
  let componentStack = ''
  if (replace) {
    frame.replacing = !saved?.error
    root.hydrating = false
    const template = region.at(-1) as Element | undefined
    const digest = template?.getAttribute?.('data-dgst')
    if (!saved?.error && digest !== '') {
      const message = (development && template?.getAttribute?.('data-msg')) ||
        'The server could not finish this Suspense boundary, likely due to an error during server rendering. Switched to client rendering.'
      failure = Object.assign(Error(message), { digest: digest || undefined })
      if (development) {
        componentStack = template?.getAttribute?.('data-cstck') || ''
        failure.stack = template?.getAttribute?.('data-stck') || failure.stack
      }
    }
  }
  boundaries.set(region, { end, replace, staged })
  pending!.set(parent, region)
  const removeComments = () => {
    remove(start)
    remove(end)
  }
  owner.finishHydration = () => {
    if (!restore) pending!.set(parent, outer!)
    let caughtByAncestor = false
    if (frame.caught)
      for (let s = owner.parent; s; s = s.parent) if (s === frame.caught) caughtByAncestor = true
    if (frame.interrupted) {
      for (const node of frame.claimed ?? []) pending?.delete(node)
      const { cause } = frame.interrupted
      const suspended = isThenable(cause)
      const next = {
        start,
        end,
        diff,
        waiting: suspended,
        error: suspended ? undefined : frame.interrupted,
        unblock: blockEvents(region),
      }
      deferred.set(owner, next)
      const retry = () => {
        if (owner.disposed || deferred.get(owner) !== next) return
        next.waiting = false
        owner.generation = (owner.generation ?? 0) + 1
        owner.retry?.()
      }
      if (suspended) cause.then(retry, retry)
      else queueRetry(retry)
      ;(owner.disposers ??= []).push(() => {
        next.unblock()
        if (deferred.get(owner) !== next) return
        deferred.delete(owner)
        while (start.nextSibling && start.nextSibling !== end) start.nextSibling.remove()
        removeComments()
      })
    } else if (replace && caughtByAncestor) {
      // The parent error boundary takes over. Its recovery can itself wait
      // for CSS, so keep the server fallback until that commit unmounts us.
      ;(owner.disposers ??= []).push(() => {
        for (const child of region) child.remove()
        removeComments()
      })
    } else {
      for (const child of region) {
        if (!replace && child.nodeType !== 8) mismatch()
        child.remove()
      }
      if (replace) {
        if (end.parentNode && staged) {
          const append =
            (parent as Element).localName === 'body' &&
            !outer?.some(
              n =>
                n.nodeType === 3 ||
                (n.nodeType === 1 && !isPersistent(n) && (n as Element).localName !== 'script')
            )
          end.parentNode.insertBefore(staged, append ? null : end)
        }
        removeComments()
      } else (owner.disposers ??= []).push(removeComments)
      if (saved?.error && !frame.caught) report(root, saved.error.cause, true)
    }
    if (failure && !frame.caught && !saved?.waiting) {
      const notify = () => root.onRecoverableError?.(failure, { componentStack })
      if (development) withStack(null, notify)
      else notify()
    }
    root.hydrating = hydrating
    root.hydration = previousFrame
    restore?.()
  }
}
const missingBoundary = Symbol('missingBoundary')
export function hydrate(
  root: Node,
  owner: Owner,
  render: () => void,
  recover: () => void,
  flush: () => void,
  cursor?: Map<Node, ChildNode[]>
) {
  const prev = pending,
    original = options
  const priorDiff = diff
  if (development) diff = new HydrationDiff()
  owner.hydrating = true
  let mismatchReport: (() => void) | undefined
  let regenerate: (() => void) | undefined
  const frame: NonNullable<Owner['hydration']> = {
    checkRemaining() {
      frame.checkRemaining = undefined
      cleanPending()
    },
    recoverMismatch(notify) {
      // Abandon the uncommitted root before refs and effects can run.
      // Nested Suspense boundaries own a separate hydration frame.
      frame.interrupted = { cause: missingBoundary }
      mismatchReport = notify
    },
  }
  owner.hydration = frame
  options = owner
  pending = cursor ?? new Map()
  try {
    if (!cursor) prepare(root)
    render()
    if (frame.interrupted) {
      const { cause } = frame.interrupted
      if (isThenable(cause)) {
        const active = pending
        const effects = owner.pendingShell
        const retry = () => {
          if (owner.pendingShell !== effects) return
          owner.pendingShell = undefined
          if (!frame.retries?.length || frame.detached) return recover()
          effects?.()
          hydrate(
            root,
            owner,
            () => {
              for (const resume of frame.retries!) resume()
              flush()
            },
            recover,
            flush,
            active
          )
        }
        cause.then(retry, retry)
      } else {
        const retry = () => {
          owner.pendingShell = undefined
          const original = Array.from(root.childNodes)
          const status: NonNullable<Owner['recovery']> = {}
          owner.recovery = status
          try {
            recover()
          } finally {
            owner.recovery = undefined
          }
          if (status.caught) return
          if (cause === missingBoundary) return mismatchReport ? mismatchReport() : notifyMismatch(owner, false)
          if (status.waiting) {
            // Keep the server output visible while the replacement waits.
            for (const child of original) if (!child.parentNode) root.appendChild(child)
            const complete = () => {
              for (const child of original) if (child.parentNode === root) child.remove()
              report(owner, cause, false)
              flushUpdates()
            }
            status.waiting.then(complete, complete)
          } else report(owner, cause, false)
        }
        if (mismatchReport) regenerate = retry
        else if (cause === missingBoundary) scheduleWork(retry)
        else queueRetry(retry)
      }
    } else {
      frame.checkRemaining?.()
      if (development && !owner.mismatch && diff?.attributes) {
        const { detail, stack } = diff.attributes
        withStack(stack, () => console.error("A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. This won't be patched up." + detail))
      }
    }
  } finally {
    if (development) diff = priorDiff
    owner.hydration = undefined
    owner.hydrating = false
    pending = prev
    options = original
  }
  regenerate?.()
}
function cleanPending() {
  for (const [parent, nodes] of pending!) {
    // Unclaimed siblings at the root may belong to a browser extension.
    // Extra children of a claimed host, however, invalidate the tree.
    if (parent === options?.container && !options.mismatch) continue
    for (const node of nodes) {
      if (node.nodeType === 8 && (node.nodeValue === '$?' || node.nodeValue === '/$')) continue
      if (
        node.nodeType === 1 &&
        ((node.parentNode as Element)?.localName === 'body' ||
          (node as Element).matches('head,body,script,style,link,meta,title,[hidden][id],input[type="hidden"]') ||
          isPersistent(node) ||
          (node.parentNode as Element)?.localName === 'head')
      )
        continue
      if (node.nodeType !== 8 && !options?.mismatch) {
        const detail = development ? diff?.mismatch(parent, undefined, undefined, undefined,
          nodes.at(-1)?.nodeType === 8 && /^\$!?$/.test(nodes.at(-1)!.nodeValue!)
            ? [nodes.at(-1)!] : nodes.filter(child => child.nodeType !== 8).reverse()) : undefined
        mismatch(false, undefined, detail, !options?.hydration?.recoverMismatch)
        if (options?.hydration?.interrupted) return
      }
      node.remove()
    }
  }
}
function mismatch(text = false, tag?: string, detail?: Difference, completed = false) {
  if (options?.mismatch || options?.hydration?.interrupted || !options?.hydrating) return
  if (options) options.mismatch = true
  const root = options
  if (!completed && options.hydration?.recoverMismatch) {
    options.hydration.recoverMismatch(() => notifyMismatch(root, text, tag, detail))
    return
  }
  for (const apply of options.hydration?.update ?? []) apply()
  if (development && completed) notifyMismatch(root, text, tag, detail)
  else enqueue('layout', () => notifyMismatch(root, text, tag, detail))
}
function notifyMismatch(root: Owner, text: boolean, tag?: string, diff?: Difference) {
  if (development && diff) {
    const message = 'Hydration failed because the server rendered ' + (text ? 'text' : 'HTML') +
      " didn't match the client. As a result this tree will be regenerated on the client." + diff.detail
    withStack(diff.stack, () => root.onRecoverableError?.(Error(message), { componentStack: diff.stack }))
    return
  }
  root.onRecoverableError?.(
    Error(
      'Hydration failed because the server rendered ' +
        (text ? 'text' : 'HTML') +
        " didn't match the client. The affected tree was regenerated on the client."
    ),
    {
      componentStack: tag ? '\n    at ' + tag + ' (<anonymous>)' : '',
    }
  )
}
function prepare(parent: Node) {
  if (!pending) return
  const children: ChildNode[] = []
  // The parser owns the document type. JSX starts at the html element.
  for (const child of parent.childNodes) if (child.nodeType !== 10) children.push(child)
  pending.set(parent, children.reverse())
  if (options?.hydration) (options.hydration.claimed ??= []).push(parent)
}
function claim(parent: Node, name: string, props?: Props, value?: string) {
  const nodes = pending?.get(parent)
  if (!nodes || options?.hydration?.interrupted) return
  if (boundaries.get(nodes)?.replace) return
  while (
    nodes.at(-1)?.nodeType === 1 &&
    (nodes.at(-1) as Element).matches('link[rel="preload"],link[rel="modulepreload"],script[async]') &&
    (nodes.at(-1) as Element).localName !== name
  )
    nodes.pop()
  // Server actions and password managers may insert extra hidden fields.
  while (nodes.at(-1)?.nodeType === 1) {
    const field = nodes.at(-1) as Element
    if (!field.matches('input[type="hidden"]')) break
    if (name === 'input' && props?.type === 'hidden' &&
      field.getAttribute('name') === (props.name == null ? null : String(props.name))) break
    nodes.pop()
  }
  while (nodes.at(-1)?.nodeType === 8) {
    const comment = nodes.pop()!
    if (comment.nodeValue === '$' && options?.hydration) {
      options.hydration.interrupted = { cause: missingBoundary }
      return
    }
    if (comment.nodeValue !== ' ') comment.remove()
  }
  if ((parent as Element).localName === 'head' || (parent as Element).localName === 'body') {
    // Third-party extensions and the streaming parser can insert resources
    // and scripts ahead of ordinary children in document singletons.
    const element = nodes
      .slice()
      .reverse()
      .findIndex(n => {
        if (name === '#text') return n.nodeType === 3
        const el = n as Element
        if (el.localName !== name) return false
        if (name === 'meta') return el.hasAttribute('itemprop') === (props?.itemProp != null)
        if (name === 'script')
          return (
            el.getAttribute('src') === (props?.src ?? null) && el.hasAttribute('async') === !!props?.async
          )
        if (name === 'link')
          return el.getAttribute('href') === props?.href && !el.hasAttribute('data-precedence')
        if (name === 'style')
          return (
            !el.hasAttribute('data-precedence') &&
            (props?.children == null || el.textContent === props.children)
          )
        return true
      })
    if (element >= 0) nodes.length -= element
  }
  // HTML parsing creates a head even when the application omitted it.
  if (
    name === 'body' &&
    (parent as Element).localName === 'html' &&
    (nodes.at(-1) as Element)?.localName === 'head'
  )
    nodes.pop()
  const next = nodes.pop()
  if (next && (next.nodeType === 3 ? '#text' : (next as Element).localName) === name) return next
  const tag = name === '#text' ? undefined : name
  const difference = development && !options?.mismatch
    ? diff?.mismatch(parent, current, tag, tag ? clientTag(tag, props) : value, next ? [next] : [])
    : undefined
  // Document singletons reconcile text via their list of host children.
  const text = !tag && !next && !parent.childNodes.length && !isSingleton(parent) && parent !== options?.container
  mismatch(text, tag, difference)
  if (!options?.hydration?.interrupted && next && !isPersistent(next) && !(next.nodeType === 1 && (next as Element).matches('style,script')))
    remove(next)
}
export function clear(parent: Element) {
  if (!pending?.has(parent) && !prepareDocument(parent)) parent.replaceChildren()
}
// html and body share their physical children with document-level siblings.
// Inherit the enclosing fragment's end marker for these logical child lists.
const documentEnds = new WeakMap<Node, Node>()
export function insert(parent: Node, node: Node, before?: Node) {
  if (!before && isSingleton(parent)) before = documentEnds.get(parent)
  if (isSingleton(node)) return
  if (pending?.has(parent) && node.parentNode === parent) return
  if (parent.nodeType === 9 || (parent as Element).localName === 'html') {
    const doc = parent.ownerDocument ?? (parent as Document)
    if (doc.body) {
      parent = doc.body
      if (pending && node.parentNode === parent) return
      if (before && !isMarker(before) && before.parentNode !== parent) before = undefined
    }
  }
  if (options?.hydration?.interrupted && pending?.has(parent) && !isMarker(node)) {
    // Keep uncommitted siblings off screen until this boundary can retry.
    options.hydration.detached = true
    const fragment = (parent.ownerDocument ?? (parent as Document)).createDocumentFragment()
    fragment.appendChild(node)
    return
  }
  if (pending?.has(parent)) {
    if (node.parentNode === parent) return
    if (isMarker(node)) {
      const range = boundaries.get(pending.get(parent)!)
      // The boundary's end comment disappears on replacement. Empty
      // slots must stay before the next sibling even after that removal.
      if (range?.staged) before = range.end.nextSibling ?? before
    } else {
      const nodes = pending.get(parent)!
      const staged = boundaries.get(nodes)?.staged
      if (staged) {
        staged.appendChild(node)
        return
      }
      // The enclosing Fragment's detached marker can be after the next
      // server sibling. The active hydration cursor takes precedence.
      before =
        (boundaries.get(nodes)?.replace ? undefined : nodes.at(-1)) ?? boundaries.get(nodes)?.end ?? before
    }
  }
  place(parent, node, before ?? null)
}
let warnedScript = false
function inertScript(doc: Document, type: unknown) {
  // Script nodes created by the fragment parser are already started.
  const container = doc.createElement('div')
  container.innerHTML = '<script></script>'
  const script = container.removeChild(container.firstChild!)
  if (development && !warnedScript && (type == null || type === '' || type === 'module' || /^(text|application)\/(java|ecma)script$/i.test(String(type)))) {
    warnedScript = true
    console.error('Encountered a script tag while rendering React component. Scripts inside React components are never executed when rendering on the client. Consider using template tag instead (https://developer.mozilla.org/en-US/docs/Web/HTML/Element/template).\n    at script' +
      (current?.name ? '\n    at ' + current.name : ''))
  }
  return script
}
let unknownTags: Set<string> | undefined
function checkTag(tag: string, node: Node) {
  let stack = '\n    at ' + tag
  for (let s = current; s; s = s.parent)
    if (s.name && s.name !== 'StrictMode') stack += '\n    at ' + s.name
  if (tag !== tag.toLowerCase())
    console.error('<' + tag + ' /> is using incorrect casing. Use PascalCase for React components, or lowercase for HTML elements.' + stack)
  if (node.constructor.name === 'HTMLUnknownElement' && !unknownTags?.has(tag) && !['dialog', 'webview'].includes(tag)) {
    ;(unknownTags ??= new Set()).add(tag)
    console.error('The tag <' + tag + '> is unrecognized in this browser. If you meant to render a React component, start its name with an uppercase letter.' + stack)
  }
}
export function element(tag: string, parent: Node, props: Props, before?: Node) {
  const is = props.is
  const doc = parent.ownerDocument ?? (parent as Document)
  const ns = (parent as Element).namespaceURI
  const svg =
    tag === 'svg' ||
    (ns === 'http://www.w3.org/2000/svg' && (parent as Element).localName !== 'foreignObject')
  const math = tag === 'math' || ns === 'http://www.w3.org/1998/Math/MathML'
  if (development && !svg && !math) checkNesting(parent, tag, props, current)
  if (development && !svg && !math && tag === 'link' && props.href && (props.onLoad || props.onError))
    checkStylesheet(tag, props, (parent as Element).localName)
  const special = !svg && !math && specialElement(doc, parent, tag, props, !!pending)
  if (special) {
    if (tag === 'html' || tag === 'body') {
      const end = before ?? documentEnds.get(parent)
      if (end) documentEnds.set(special, end)
      else documentEnds.delete(special)
    }
    if (pending) {
      if (isSingleton(special) && options?.hydrating && options.hydration) {
        ;(options.hydration.update ??= []).push(() => {
          for (const attr of Array.from(special.attributes)) special.removeAttribute(attr.name)
        })
      }
      if (isSingleton(special) && !options?.hydrating) {
        if (tag === 'html' && doc.head) {
          for (const attr of Array.from(doc.head.attributes)) doc.head.removeAttribute(attr.name)
          for (const el of doc.head.querySelectorAll('[itemprop]')) el.remove()
        }
        for (const attr of Array.from(special.attributes)) special.removeAttribute(attr.name)
      }
      const nodes = pending.get(special.parentNode ?? parent)
      const i = nodes?.indexOf(special) ?? -1
      if (i >= 0) nodes!.splice(i, 1)
      if (special.parentNode && !pending.has(special)) prepare(special)
    }
    if (development && pending && !isSingleton(special)) diff?.resource(parent, tag, current)
    if (development && isSingleton(special) && (parent.nodeType === 9 || (parent as Element).localName === 'html')) {
      recordHost(special, parent, tag, props, current)
      if (pending && options?.hydrating) diff?.claim(special, props, current)
    }
    registerHost(special, parent)
    return special
  }
  const existing = pending && claim(contentParent(parent), tag, props)
  const node =
    existing ??
    (svg
      ? doc.createElementNS('http://www.w3.org/2000/svg', tag)
      : math
        ? doc.createElementNS('http://www.w3.org/1998/Math/MathML', tag)
        : tag === 'script' ? inertScript(doc, props.type)
        : typeof is === 'string'
          ? doc.createElement(tag, { is })
          : doc.createElement(tag))
  if (development && !existing && !svg && !math && !tag.includes('-') && !is) checkTag(tag, node)
  if (development) recordHost(node, parent, tag, props, current)
  registerHost(node, parent)
  if (tag === 'img' && !existing && !svg && !math) mountImage(node as HTMLImageElement)
  if (!existing && props.autoFocus && /^(input|button|textarea|select)$/.test(tag))
    enqueue('layout', () => {
      if (node.parentNode) (node as HTMLElement).focus()
    })
  if (existing) {
    if (development) diff?.claim(node as Element, props, current)
    if (tag === 'form') {
      for (const field of (node as Element).querySelectorAll('input[type="hidden"][data-rebit-field]'))
        field.remove()
    }
    if (props.suppressHydrationWarning) suppressedText.set(node, !Array.isArray(props.children))
    else suppressedText.delete(node)
    prepare(node)
    if (options?.hydration && tag === 'meta')
      (options.hydration.update ??= []).push(() => {
        for (const attr of Array.from((node as Element).attributes))
          (node as Element).removeAttribute(attr.name)
      })
  }
  return node
}
export function textNode(value: string, parent: Node) {
  if (development && value) checkNesting(parent, '#text', {}, current, value)
  const suppress = pending && suppressedText.has(parent)
  if (suppress && suppressedText.get(parent) && !pending?.get(parent)?.length) return marker(parent)
  const existing = pending && value && claim(contentParent(parent), '#text', undefined, value)
  if (existing) {
    if ((parent as Element).localName === 'title' && isHeadNode(parent)) {
      existing.nodeValue = value
      return existing
    }
    if (
      !suppress &&
      existing.nodeValue !== value &&
      existing.nodeValue !== value.replace(/\r\n?/g, '\n').replace(/[\u0000\uFFFD]/g, '')
    ) {
      mismatch(true, undefined, development ? diff?.mismatch(parent, current, undefined, value, [existing]) : undefined)
      if (!options?.hydration?.interrupted) existing.nodeValue = value
    }
    return existing
  }
  return (parent.ownerDocument ?? (parent as Document)).createTextNode(value)
}
export function keepContent(node: Node) {
  pending?.delete(node)
}
export function deferAttribute(el: HTMLElement, fn: () => void) {
  if (!options?.hydration || options.mismatch || !isHydrating(el)) return false
  ;(options.hydration.update ??= []).push(fn)
  return true
}
export function isHydrating(node: Node) {
  return !!options?.hydrating && !!pending?.has(node)
}
