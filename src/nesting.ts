import { propOwners, withStack } from './development.js'
import { getOwner, type Scope } from './lifecycle.js'
import type { Props } from './jsx-runtime.js'

// During mounting, children are created before their parent is inserted.
// Follow the logical host parents, stopping at the current root or portal.
type Frame = { tag: string; parent: Node; props: Props; owner?: Scope }
const frames = new WeakMap<Node, Frame>()
const warned = new Set<string>()
const endsParagraph = /^(address|article|aside|blockquote|center|details|dialog|dir|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|listing|main|menu|nav|ol|p|pre|section|table|ul)$/
function invalidParent(parent: string, tag: string) {
  switch (tag) {
    case 'html': return true
    case 'head': return parent !== 'html' && parent !== 'body'
    case 'body': return parent !== 'html'
    case 'tr': return !/^(tbody|thead|tfoot)$/.test(parent)
    case 'td': case 'th': return parent !== 'tr'
    case 'col': return parent !== 'colgroup'
    case 'tbody': case 'thead': case 'tfoot': case 'caption': case 'colgroup': return parent !== 'table'
  }
  if (/^h[1-6]$/.test(parent) && /^h[1-6]$/.test(tag)) return true
  if (parent === 'select') return /^(select|input|textarea)$/.test(tag)
  if (parent === 'table' || parent === 'tr' || /^(tbody|thead|tfoot|colgroup)$/.test(parent))
    return !/^(style|script|template)$/.test(tag)
  return false
}
function ancestor(parent: Node, tag: string): Node | undefined {
  if (!endsParagraph.test(tag) && !/^(a|button|li|nobr|dt|dd)$/.test(tag)) return
  let node: Node | undefined = parent
  let inButton = false
  while (node) {
    const name = (node as Element).localName
    if (!name || /^(foreignObject|object|template|applet|td|th|table)$/.test(name)) break
    if (name === 'p' && !inButton && endsParagraph.test(tag)) return node
    if (name === tag && /^(a|button|li|form|nobr)$/.test(tag)) return node
    if (/^(dt|dd)$/.test(tag) && /^(dt|dd)$/.test(name)) return node
    if (tag === 'li' && /^(ol|ul|dd|dt|section)$/.test(name)) break
    if (name === 'button') inButton = true
    if (node === getOwner().container) break
    node = frames.get(node)?.parent
  }
}
function stack(tag: string, owner?: Scope) {
  let text = '\n    at ' + tag
  for (let s = owner; s; s = s.debugOwner === undefined ? s.parent : s.debugOwner ?? undefined)
    if (s.name && s.name !== 'StrictMode') text += '\n    at ' + s.name
  return text
}
function describe(tag: string, props: Props) {
  let text = '<' + tag
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || value == null) continue
    const repr = typeof value === 'string' ? JSON.stringify(value)
      : typeof value === 'function' ? '{function ' + value.name + '}'
      : key === 'ref' && value.current === null ? '{{current:null}}' : '{...}'
    text += ' ' + key + '=' + repr
  }
  return text + '>'
}
export function checkNesting(parent: Node, tag: string, props: Props, owner?: Scope, text?: string) {
  const name = (parent as Element).localName
  if (parent.nodeType === 9 || name === 'html') {
    const suffix = name === 'html' && !owner ? '\n    at html' : ''
    if ((tag === 'link' || tag === 'script') && (props.onLoad || props.onError))
      console.error('Cannot render a <' + tag + '> with onLoad or onError listeners outside the main document. Try removing onLoad={...} and onError={...} or moving it into the root <head> tag or somewhere in the <body>.' + suffix)
    else if (tag === 'link' && props.rel === 'stylesheet' && props.precedence == null && props.itemProp == null)
      console.error('Cannot render a <link rel="stylesheet" /> outside the main document without knowing its precedence. Consider adding precedence="default" or moving it into the root <head> tag.' + suffix)
    else if (tag === 'style' && props.itemProp == null && (!props.href || props.precedence == null))
      console.error('Cannot render a <style> outside the main document without knowing its precedence and a unique href key. React can hoist and deduplicate <style> tags if you provide a `precedence` prop along with an `href` prop that does not conflict with the `href` values used in any other hoisted <style> or <link rel="stylesheet" ...> tags.  Note that hoisting <style> tags is considered an advanced feature that most will not use directly. Consider moving the <style> tag to the <head> or consider adding a `precedence="default"` and `href="some unique resource identifier"`.' + suffix)
    else if (tag === 'script' && !props.async && props.itemProp == null)
      console.error('Cannot render a sync or defer <script> outside the main document without knowing its order. Try adding async="" or moving it into the root <head> tag.' + suffix)
    else if (tag === 'noscript' || tag === 'template')
      console.error('Cannot render <' + tag + '> outside the main document. Try moving it into the root <head> tag.' + suffix)
    else if (props.itemProp != null && /^(title|meta|script|link|style)$/.test(tag))
      withStack(null, () => console.error('Cannot render a <' + tag + '> outside the main document if it has an `itemProp` prop. `itemProp` suggests the tag belongs to an `itemScope` which can appear anywhere in the DOM. If you were intending for React to hoist this <' +
        tag + '> remove the `itemProp` prop. Otherwise, try moving this tag into the <head> or <body> of the Document.' + suffix))
  }
  if (!name || (parent === getOwner().container && tag === 'head' && (name === 'div' || !!getOwner().hydrating))) return
  const direct = invalidParent(name, tag) || (name === 'html' &&
    (tag === 'template' || tag === 'noscript' || props.itemProp != null ||
      (tag === 'style' && (!props.href || props.precedence == null)) || (tag === 'script' && !props.async)))
  const bad = direct ? parent : ancestor(parent, tag)
  if (!bad) return
  const outer = (bad as Element).localName
  const key = [tag, outer, direct, text?.trim() === ''].join(':')
  if (warned.has(key)) return
  warned.add(key)
  const whitespace = text !== undefined && !text.trim()
  const child = text === undefined ? '<' + tag + '>' : (whitespace ? 'whitespace ' : '') + 'text nodes'
  let message = 'In HTML, ' + child + ' cannot be a ' + (direct ? 'child' : 'descendant') + ' of <' + outer + '>.'
  if (tag === 'tr' && outer === 'table')
    message += ' Add a <tbody>, <thead> or <tfoot> to your code to match the DOM tree generated by the browser.'
  if (whitespace) message += " Make sure you don't have any extra whitespace between tags on each line of your source code."
  message += '\nThis will cause a hydration error.'
  const path = []
  let scope = owner
  let boundary: Scope | undefined
  let node = parent
  while (node !== getOwner().container && frames.has(node)) {
    const frame = frames.get(node)!
    for (; scope && scope !== frame.owner; scope = scope.parent) {
      if (!scope.name || (scope.name === 'Activity' && scope.parent?.name === 'Suspense')) continue
      let label = '<' + scope.name + '>'
      if (scope.name === 'Suspense') {
        boundary ??= scope
        const fallback = scope.debugProps?.fallback
        if (typeof fallback === 'string') label = describe(scope.name, {
          fallback: fallback.length > 10 ? fallback.slice(0, 10) + '...' : fallback,
        })
      }
      path.unshift({ label, mark: false })
    }
    path.unshift({ label: describe(frame.tag, frame.props), mark: node === bad && (text === undefined || Array.isArray(frame.props.children)) })
    node = frame.parent
  }
  if (path.length && bad !== getOwner().container) {
    for (; scope; scope = scope.parent)
      if (scope.name) path.unshift({ label: '<' + scope.name + '>', mark: false })
    if (bad === parent && name !== 'html')
      for (const previous of Array.from(parent.childNodes))
        if (previous.nodeType === 1) {
          const sibling = frames.get(previous)?.owner
          const label = sibling && sibling !== owner ? sibling.name : (previous as Element).localName
          path.push({ label: '<' + label + '>', mark: false, sibling: true })
        }
    path.push({ label: text === undefined ? describe(tag, props) : whitespace ? '{' + JSON.stringify(text) + '}' : text, mark: true })
    let depth = 0
    const children = frames.get(parent)?.props.children
    const inner = boundary?.debugProps?.children ?? children
    const siblings = frames.get(frames.get(parent)!.parent)?.props.children
    const index = name === 'html' && Array.isArray(inner) ? inner.findIndex(child => child?.props === props) : -1
    if (index > 0) for (const previous of inner.slice(0, index)) {
      if (typeof previous?.type === 'string')
        path.splice(path.length - 1, 0, { label: '<' + previous.type + '>', mark: false, sibling: true })
    }
    const outerIndex = boundary && Array.isArray(children)
      ? children.findIndex(child => child?.props === boundary?.debugProps) : index
    const more = Array.isArray(children) && children.length > (outerIndex >= 0 ? outerIndex : parent.childNodes.length) + 1
    const trailing = text !== undefined && Array.isArray(siblings) && siblings.length > 1
    message += '\n\n' + path.map(frame => {
      const row = (frame.mark ? '> ' : '  ') + '  '.repeat(depth) + frame.label
      if (!('sibling' in frame)) depth++
      return row
    }).join('\n') + '\n'
    if (trailing) message += '  '.repeat(Math.max(1, depth - 2)) + '...\n'
    else if (more) message += '  '.repeat(path.findIndex(frame => frame.mark) + 2) + '...\n'
  }
  const source = propOwners.has(props) ? propOwners.get(props) as Scope | null : owner
  withStack(null, () => console.error(message + stack(text === undefined ? tag : name, source ?? undefined)))
  const frame = frames.get(bad)
  if (frame && text === undefined && (bad !== parent || frame.owner !== (source ?? undefined) || boundary))
    withStack(null, () => console.error('<' + outer + '> cannot contain a nested <' + tag + '>.\nSee this log for the ancestor stack trace.' +
      stack(outer, frame.owner)))
}
export function recordHost(node: Node, parent: Node, tag: string, props: Props, owner?: Scope) {
  if (node !== parent) frames.set(node, { parent, tag, props, owner })
}

export function updateHostProps(node: Node, props: Props) {
  const frame = frames.get(node)
  if (frame) frame.props = props
}
