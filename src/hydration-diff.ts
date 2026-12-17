import { attributeValue, style } from './props.js'
import type { Props } from './jsx-runtime.js'
import type { Scope } from './lifecycle.js'

type Frame = { name: string; props: Props; scope?: Scope }
export type Difference = { detail: string; stack: string }
const hints = [
  ' This can happen if a SSR-ed Client Component used:',
  '',
  "- A server/client branch `if (typeof window !== 'undefined')`.",
  '- Variable input such as `Date.now()` or `Math.random()` which changes each time it\'s called.',
  "- Date formatting in a user\'s locale which doesn\'t match the server.",
  '- External changing data without sending a snapshot of it along with the HTML.',
  '- Invalid HTML tag nesting.',
  '',
  'It can also happen if the client has a browser extension installed which messes with the HTML before React loaded.',
  '',
  'https://react.dev/link/hydration-mismatch',
  '',
].join('\n')
const aliases: Record<string, string> = { 'xlink:href': 'xlinkHref', class: 'className', for: 'htmlFor', tabindex: 'tabIndex' }
const label = (name: string) => Object.hasOwn(aliases, name) ? aliases[name] : name
function display(value: any): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value?.$$typeof) return '{<' + String(value.type?.name || value.type) + '>}'
  if (value && typeof value === 'object')
    return '{{' + Object.keys(value).map(k => k + ':' + (value[k] !== null && typeof value[k] === 'object' ? '...' : typeof value[k] === 'string' ? JSON.stringify(value[k]) : String(value[k]))).join(',') + '}}'
  return '{' + String(value) + '}'
}
function describe(name: string, props: Props) {
  let text = '<' + name
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || key === 'ref' || typeof value === 'function' || value == null) continue
    text += ' ' + key + '=' + display(value)
  }
  return text + '>'
}
function describeNode(node: Node) {
  if (node.nodeType === 8) return '<Suspense>'
  if (node.nodeType === 3) return node.nodeValue
  const el = node as Element
  return describe(el.localName, Object.fromEntries(Array.from(el.attributes, attr => [label(attr.name), attr.value])))
}
const indent = (depth: number) => '  '.repeat(depth + 1)

// Keep the development-only descriptions separate from the hydration cursor.
// A successful hydration does not retain the server's nodes or their props.
export class HydrationDiff {
  hosts = new WeakMap<Node, Frame>()
  private resources = new WeakMap<Node, { tag: string; scope?: Scope }[]>()
  resource(parent: Node, tag: string, scope?: Scope) {
    const list = this.resources.get(parent) ?? []
    list.push({ tag, scope })
    this.resources.set(parent, list)
  }
  attributes?: Difference
  attributeDepth = -1
  changedHosts = new WeakSet<Node>()
  path(parent: Node, scope?: Scope) {
    const frames: Frame[] = []
    let node: Node | null = parent
    let s = scope ?? this.hosts.get(parent)?.scope
    while (node) {
      while (s && s.container === node) {
        if (s.name && s.name !== 'StrictMode' && s.name !== 'Activity')
          frames.unshift({ name: s.name, props: s.debugProps ?? {} })
        s = s.parent
      }
      const host = this.hosts.get(node)
      if (!host) break
      frames.unshift(host)
      node = node.parentNode
    }
    return frames.map((f, index) => indent(index) + describe(f.name, f.props))
  }
  stack(name: string, scope?: Scope) {
    let result = '\n    at ' + name + ' (<anonymous>)'
    for (let s = scope; s; s = s.parent)
      if (s.name && !['StrictMode', 'Activity', 'Suspense'].includes(s.name)) result += '\n    at ' + s.name + ' (<anonymous>)'
    return result
  }
  mismatch(parent: Node, scope: Scope | undefined, tag: string | undefined, client: string | undefined, server: Node[]) {
    const host = this.hosts.get(parent)
    const path = this.path(parent, scope)
    const base = path.length
    const pad = indent(base)
    // Resource nodes are physically in the head. Describe their logical
    // siblings in the hydration path even when they have no DOM position.
    const resources = this.resources.get(parent)?.filter(row => row.scope === scope)
    if (resources?.length) {
      const hostIndex = host ? path.map(row => row.trimStart()).lastIndexOf(describe(host.name, host.props)) : -1
      if (hostIndex >= 0) {
        const siblings = []
        for (let node = parent.previousSibling; node; node = node.previousSibling)
          if (node.nodeType === 1 && this.hosts.has(node))
            siblings.unshift(indent(hostIndex) + '<' + (node as Element).localName + '>')
        path.splice(hostIndex, 0, ...siblings)
      }
      for (const resource of resources) path.push(pad + '<' + resource.tag + '>')
    }
    const singleText = typeof host?.props.children === 'string'
    let preceding = 0
    if (client !== undefined && !singleText) {
      for (const node of Array.from(parent.childNodes)) {
        if (node === server[0]) break
        if (node.nodeType === 1 || node.nodeType === 3) preceding++
        if (node.nodeType === 1) {
          let depth = base
          for (let s = scope; s && s.container === parent && s !== this.hosts.get(node)?.scope; s = s.parent) depth--
          depth = Math.max(0, depth)
          path.splice(path.length - (base - depth), 0, indent(depth) + '<' + (node as Element).localName + '>')
        }
      }
    }
    if (client !== undefined) path.push('+' + pad.slice(1) + client)
    for (const node of server) path.push('-' + pad.slice(1) + describeNode(node))
    if (client !== undefined && !server.length && singleText) path.push('-' + pad.slice(1))
    let children = host?.props.children
    for (let s = scope; s && s.container === parent; s = s.parent)
      if (s.name === 'Suspense') children = s.debugProps?.children
    if (children?.type === Symbol.for('react.fragment')) children = children.props.children
    if (client !== undefined && Array.isArray(children) && children.filter(Boolean).length > preceding + 1)
      path.push(pad + '...')
    return { detail: hints + '\n' + path.join('\n') + '\n', stack: this.stack(tag || host?.name || 'Root', scope ?? host?.scope) }
  }
  claim(node: Element, props: Props, scope?: Scope) {
    const name = node.localName
    this.hosts.set(node, { name, props, scope })
    if (props.suppressHydrationWarning || !node.parentNode || name.includes('-')) return
    const canonical = new Map(Object.keys(props).map(key => [key.toLowerCase(), key]))
    const server = new Map(Array.from(node.attributes, attr =>
      [canonical.get(attr.name) ?? canonical.get(label(attr.name).toLowerCase()) ?? label(attr.name), attr.value]))
    if (server.has('data-rebit-action')) {
      server.delete('data-rebit-action')
      server.set(name === 'form' ? 'action' : 'formAction', 'function')
    }
    const path = this.path(node.parentNode, scope)
    const pad = indent(path.length)
    const lines = [pad + '<' + name]
    const action = typeof props.action === 'function' || typeof props.formAction === 'function'
    let changed = false
    for (const key of new Set([...Object.keys(props), ...server.keys()])) {
      if (action && (key === 'ref' || key === 'type' || key === 'action' || key === 'formAction')) {
        const val = props[key]
        if (val != null) lines.push(pad + '  ' + key + '=' + (typeof val === 'function' ? '{function ' + val.name + '}' : display(val)))
        continue
      }
      if (/^(children|ref|key|defaultValue|defaultChecked|value|checked|nonce|suppressHydrationWarning|autoFocus)$|^on[A-Z]/.test(key)) continue
      const value = props[key] ?? null
      if (typeof value === 'function' || typeof value === 'boolean' || typeof value === 'symbol') continue
      if (key === 'dangerouslySetInnerHTML' && value) {
        const template = node.ownerDocument.createElement('template')
        template.innerHTML = value.__html ?? ''
        if (node.innerHTML !== template.innerHTML) {
          changed = true
          lines.push(pad + '  dangerouslySetInnerHTML={{', '+' + pad + '   __html: ' + JSON.stringify(value.__html),
            '-' + pad + '   __html: ' + JSON.stringify(node.innerHTML), pad + '  }}')
        }
        continue
      }
      if (/^(href|src|xlinkHref)$/.test(key) && attributeValue(key, value, name) === (server.get(key) ?? null)) continue
      if (!(action && value != null && /^(method|encType|target|formMethod|formTarget|formEncType)$/.test(key)) && !['href', 'src', 'xlinkHref', 'className', 'dir', 'tabIndex', 'style', 'title', 'id', 'htmlFor', 'lang', 'action', 'formAction'].includes(key) && !/^(aria|data)-/.test(key)) continue
      let previous: any = server.get(key) ?? null
      if ((key === 'action' || key === 'formAction') && previous !== 'function' &&
        attributeValue(key, value, name) === previous) continue
      if (key === 'style') {
        if ((node.ownerDocument as any).documentMode) continue
        if ((value && style(value) || null) === previous) continue
        if (previous !== null) {
          const css = (node as HTMLElement).style
          previous = Object.fromEntries(Array.from(css, k => [k, css.getPropertyValue(k)]))
          if (value && display(value).length + pad.length > 50) {
            changed = true
            lines.push(pad + '  style={{')
            for (const k of new Set([...Object.keys(value), ...Object.keys(previous)])) {
              if (Object.hasOwn(value, k)) lines.push('+' + pad + '   ' + k + ': ' + JSON.stringify(value[k]))
              if (Object.hasOwn(previous, k)) lines.push('-' + pad + '   ' + k + ': ' + JSON.stringify(previous[k]))
            }
            lines.push(pad + '  }}')
            continue
          }
        }
      }
      if ((value == null ? null : String(value).replace(/\r\n?/g, '\n').replace(/[\u0000\uFFFD]/g, '')) ===
        (typeof previous === 'string' ? previous.replace(/[\u0000\uFFFD]/g, '') : previous)) {
        lines.push(pad + '  ' + key + '=' + display(value))
      } else {
        changed = true
        if (Object.hasOwn(props, key)) lines.push('+' + pad + ' ' + key + '=' + display(value))
        lines.push('-' + pad + ' ' + key + '=' + display(previous))
      }
    }
    if (!changed) return
    lines.push(pad + '>')
    const detail = hints + '\n' + [...path, ...lines].join('\n') + '\n'
    if (!this.attributes) this.attributes = { detail, stack: this.stack(name, scope) }
    else {
      const prefix = this.changedHosts.has(node.parentNode) ? [] : path.slice(1)
      if (node.parentNode.nodeName === 'HTML' && node.previousElementSibling &&
          this.hosts.has(node.previousElementSibling) && !this.changedHosts.has(node.previousElementSibling))
        prefix.push(pad + '<' + node.previousElementSibling.localName + '>')
      this.attributes.detail += [...prefix, ...lines].join('\n') + '\n'
    }
    this.changedHosts.add(node)
    if (path.length > this.attributeDepth) {
      this.attributes.stack = this.stack(name, scope)
      this.attributeDepth = path.length
    }
  }
}
export function clientTag(name: string, props?: Props) {
  return describe(name, props ?? {})
}
