import { current } from './lifecycle.js'
import { development } from './development.js'
import { hint, imageHint, inheritHint, type Resource } from './head.js'
import { printTag, type DocumentOptions } from './server-html.js'
import type { Props } from './jsx-runtime.js'

type Record = Resource & { priority: number; sent?: boolean }

// A request owns its own hint ledger. Assets may be requested during a
// suspended render. Ordinary metadata is committed only with the visible tree.
export class Head {
  private entries = new Map<string, Record>()
  private sequence = 0
  private images = 0
  private precedence = new Map<string, number>()
  private emitted = new Set<string>()
  private late = false
  private links = new Map<string, string>()
  constructor(readonly options: DocumentOptions) {}
  beginStreaming() {
    this.late = true
  }
  discover(resource: Resource) {
    const key = resource.key!
    if (resource.tag === 'style' && resource.props.nonce != null) {
      const expected = typeof this.options.nonce === 'object' ? this.options.nonce.style : undefined
      if (development && expected !== resource.props.nonce)
        console.error('React encountered a style tag with `precedence` "' + resource.props['data-precedence'] +
          '" and `nonce` "' + resource.props.nonce + '". When React manages style rules using `precedence` it will only include ' +
          (expected == null ? 'a nonce attributes if you also provide the same style nonce value as a render option.'
            : 'rules if the nonce matches the style nonce "' + expected + '" that was included with this render.') + '\n    at style')
      if (typeof this.options.nonce === 'object' && expected !== resource.props.nonce) return
    }
    if (!this.late || resource.tag === 'style') return this.add(resource)
    if (this.entries.has(key) || this.links.has(key)) return
    const preload = this.entries.get('preload:' + key)
    const link = inheritHint(resource, preload?.props)
    this.links.set(key, printTag('link', link.props))
    this.preload(link)
  }
  orderStyles([links]: import('./server-stream.js').Styles) {
    if (links.length < 2) return
    const order = new Map([...this.links.values()].map((html, i) => [html, i]))
    links.sort((a, b) => order.get(a.html)! - order.get(b.html)!)
  }
  requiresCSS(resource: Resource) {
    return !!resource.key && this.links.has(resource.key)
  }
  dependency(resource: Resource, [links, rules]: import('./server-stream.js').Styles, visible = true) {
    if (resource.tag === 'style') rules.push(resource.props['data-href'])
    const link = this.links.get(resource.key!)
    if (link) {
      const first = links.find(item => item.html === link)
      if (first) first.blocking ||= visible
      else links.push({ html: link, blocking: visible })
    }
  }
  request(resource: Resource) {
    if (this.late && resource.key?.startsWith('style:')) this.preload(resource)
    else this.add(resource)
  }
  image(props: Props) {
    const resource = imageHint(props)
    if (resource) this.add(resource, true)
  }
  add(resource: Resource, image = false) {
    const { tag, props: p } = resource
    const key = resource.key ?? 'metadata:' + this.sequence++
    const prev = this.entries.get(key)
    if (prev?.sent || this.emitted.has(key)) return
    let priority = 10
    if (tag === 'meta' && p.charSet != null) priority = 0
    else if (resource.key && (p.rel === 'preconnect' || p.rel === 'dns-prefetch')) priority = 1
    else if (tag === 'meta' && p.name === 'viewport') priority = 2
    else if (resource.key && p.rel === 'preload' && p.as === 'font') priority = 3
    else if (
      p.rel === 'preload' &&
      p.as === 'image' &&
      (p.fetchPriority === 'high' || (image && this.images < 10))
    )
      priority = 4
    else if (key.startsWith('style:')) priority = 5
    else if (tag === 'script') priority = 7
    else if (key.startsWith('preload:')) priority = 8
    if (prev && prev.priority <= priority) return
    if (priority === 4) {
      this.images++
      if (prev) {
        this.entries.delete(key)
        resource = prev
      }
    }
    if (key.startsWith('preload:') && this.entries.has(key.slice(8))) return
    const preload = this.entries.get('preload:' + key)
    if (development && preload && tag === 'style')
      console.error('React encountered a hoistable style tag for the same href as a preload: "' + p['data-href'] +
        '". When using a style tag to inline styles you should not also preload it as a stylsheet.\n    at style' + (current?.name ? '\n    at ' + current.name : ''))
    if (preload && tag !== 'style') {
      resource = inheritHint(resource, preload.props)
      this.entries.delete('preload:' + key)
    }
    const group = p['data-precedence']
    if (group != null && !this.precedence.has(group)) this.precedence.set(group, this.precedence.size)
    this.entries.set(key, { ...resource, priority })
  }
  preload(resource: Resource) {
    const p = resource.props
    if (p.noModule) return
    const asset =
      resource.tag === 'script'
        ? hint(p.type === 'module' ? 'modulepreload' : 'preload', p.src, { ...p, as: 'script' })
        : resource.tag === 'link'
          ? hint('preload', p.href, { ...p, as: 'style' })
          : undefined
    if (asset) {
      if (resource.tag === 'link' && p.crossOrigin != null) asset.props.crossOrigin = p.crossOrigin
      this.add(asset)
    }
  }
  private ordered() {
    return [...this.entries.values()]
      .filter(r => !r.sent)
      .sort(
        (a, b) =>
          a.priority - b.priority ||
          (a.priority === 5
            ? this.precedence.get(a.props['data-precedence'])! -
              this.precedence.get(b.props['data-precedence'])!
            : 0)
      )
  }
  headers() {
    const emit = this.options.onHeaders
    if (!emit) return
    let value = ''
    const limit = this.options.maxHeadersLength ?? 2000
    for (const entry of this.ordered()) {
      if (![1, 3, 4].includes(entry.priority)) continue
      const { href, rel, ...options } = entry.props
      if (!href || options.imageSrcSet) continue
      let part = '<' + href.replace(/[\x00-\x20<>]/g, encodeURIComponent) + '>; rel=' + rel
      for (const field of [
        'as',
        'crossOrigin',
        'type',
        'integrity',
        'nonce',
        'media',
        'fetchPriority',
        'referrerPolicy',
      ]) {
        const v = options[field]
        if (typeof v === 'string')
          part +=
            '; ' +
            field.toLowerCase() +
            '="' +
            v.replace(/[\r\n]/g, encodeURIComponent).replace(/["\\]/g, '\\$&') +
            '"'
      }
      const next = value ? value + ', ' + part : part
      if (next.length > limit) break
      value = next
      entry.sent = true
    }
    emit(value ? { Link: value } : {})
  }
  flush(bootstrap = '') {
    let output = ''
    const entries = this.ordered()
    const styleGroups = new Map<string, Props>()
    for (const entry of entries) {
      if (entry.tag !== 'style') continue
      const p = entry.props
      const group = p['data-precedence']
      const block = styleGroups.get(group)
      if (block) {
        block.children += p.children ?? ''
        block['data-href'] += ' ' + p['data-href']
      } else {
        const nonce = typeof this.options.nonce === 'object' ? this.options.nonce.style : undefined
        styleGroups.set(group, { ...p, children: p.children ?? '', nonce })
      }
    }
    for (const entry of entries) {
      entry.sent = true
      if (entry.key) this.emitted.add(entry.key)
      if (entry.priority > 5 && bootstrap) {
        output += bootstrap
        bootstrap = ''
      }
      if (entry.tag === 'style') {
        const group = entry.props['data-precedence']
        const p = styleGroups.get(group)
        if (p) output += printTag('style', this.late ? { ...p, media: 'not all' } : p)
        styleGroups.delete(group)
      } else output += printTag(entry.tag, entry.props)
    }
    return output + bootstrap
  }
}
