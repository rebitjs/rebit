import { escape, scriptNonce, type DocumentOptions } from './server-html.js'

// A single versioned, stateless instruction is installed with the shell.
// All request data travels in escaped arguments, never in executable code.
type Sheet = HTMLLinkElement & { __rebitLoading?: Promise<void> }
export type Styles = [{ html: string; blocking: boolean }[], string[]]
export type ErrorDetails = [message: string, stack: string, componentStack: string]
function reveal(id: string, segment: string | null, digest: string | null, [links, rules]: Styles, details?: ErrorDetails) {
  const anchor = document.getElementById(id)
  const content = segment && document.getElementById(segment)
  if (content) content.remove()
  if (!anchor) return
  if (id.slice(0, id.lastIndexOf(':')).endsWith('P') && content) {
    while (content.firstChild) anchor.parentNode!.insertBefore(content.firstChild, anchor)
    anchor.remove()
    return
  }
  const start = anchor.previousSibling as Comment & { _reactRetry?: () => void; __rebitWaiting?: boolean }
  if (!start) return
  const finish = (failed: boolean) => {
    if (!anchor.parentNode || !start.parentNode) return
    if (failed || segment === null) {
      start.data = '$!'
      if (failed) anchor.setAttribute('data-dgst', 'CSS failed to load')
      else {
        if (digest != null) anchor.setAttribute('data-dgst', digest)
        if (details) {
          anchor.setAttribute('data-msg', details[0])
          anchor.setAttribute('data-stck', details[1])
          anchor.setAttribute('data-cstck', details[2])
        }
      }
    } else if (content) {
      let node: ChildNode | null = anchor
      let level = 0
      while (node) {
        if (node.nodeType === 8) {
          if (node.nodeValue === '/$') {
            if (!level) break
            level--
          } else if (/^\$[!?]?$/.test(node.nodeValue!)) level++
        }
        const next: ChildNode | null = node.nextSibling
        node.remove()
        node = next
      }
      while (content.firstChild) start.parentNode!.insertBefore(content.firstChild, node)
      start.data = '$'
    }
    delete start.__rebitWaiting
    start._reactRetry?.()
  }
  const insert = (el: Element) => {
    const group = el.getAttribute('data-precedence')
    let after: Element | undefined
    for (const entry of document.head.querySelectorAll('link[data-precedence],style[data-precedence]')) {
      if (after?.getAttribute('data-precedence') === group && entry.getAttribute('data-precedence') !== group)
        break
      after = entry
    }
    document.head.insertBefore(el, after ? after.nextSibling : document.head.firstChild)
  }
  const waits: Promise<void>[] = []
  for (const { html, blocking } of links) {
    // Parse in an inert template so event handlers are attached before the
    // browser can fetch the stylesheet, including on a cache hit.
    const template = document.createElement('template')
    template.innerHTML = html
    let link = template.content.firstElementChild as Sheet
    const prev = Array.from(document.head.querySelectorAll('link[rel="stylesheet"]')).find(
      el => el.getAttribute('href') === link.getAttribute('href')
    ) as Sheet | undefined
    if (prev) link = prev
    else {
      link.__rebitLoading = new Promise<void>((resolve, reject) => {
        link.addEventListener('load', () => resolve(), { once: true })
        link.addEventListener('error', () => reject(), { once: true })
      })
      const loaded = link.__rebitLoading as Promise<void> & { settled?: boolean }
      const settled = () => {
        loaded.settled = true
      }
      loaded.then(settled, settled)
      insert(link)
    }
    if (
      blocking &&
      link.__rebitLoading &&
      (!link.media || window.matchMedia?.(link.media)?.matches !== false)
    )
      waits.push(link.__rebitLoading)
  }
  if (rules.length)
    for (const style of document.querySelectorAll('style[data-href][media="not all"]')) {
      if (
        style
          .getAttribute('data-href')!
          .split(/\s+/)
          .some(href => rules.includes(href))
      ) {
        style.removeAttribute('media')
        insert(style)
      }
    }
  if (waits.length) {
    start.__rebitWaiting = true
    Promise.all(waits).then(
      () => finish(false),
      () => finish(true)
    )
  } else finish(false)
}
function instruction(options: DocumentOptions, source: string) {
  const nonce = scriptNonce(options)
  return '<script' + (nonce == null ? '' : ' nonce="' + escape(nonce) + '"') + '>' + source + '</script>'
}
export function install(options: DocumentOptions) {
  return instruction(options, 'window.__rebitReveal1=' + reveal.toString())
}
const wrappers: Record<string, [string, string, string]> = {
  table: ['', 'table', ''],
  thead: ['<table hidden>', 'thead', '</table>'],
  tbody: ['<table hidden>', 'tbody', '</table>'],
  tfoot: ['<table hidden>', 'tfoot', '</table>'],
  colgroup: ['<table hidden>', 'colgroup', '</table>'],
  tr: ['<table hidden><tbody>', 'tr', '</tbody></table>'],
  svg: ['', 'svg', ''],
  math: ['', 'math', ''],
}
export function segmentHTML(options: DocumentOptions, index: number, context: string, html: string) {
  const segment = (options.identifierPrefix ?? '') + 'S:' + index.toString(16)
  const [before, tag, after] = Object.hasOwn(wrappers, context) ? wrappers[context] : ['', 'div', '']
  return before + '<' + tag + ' hidden id="' + escape(segment) + '">' + html + '</' + tag + '>' + after
}
export function completion(
  options: DocumentOptions,
  index: number,
  context: string,
  html: string | undefined,
  digest: string | null | undefined,
  styles: Styles,
  partial = false,
  details?: ErrorDetails
) {
  const prefix = options.identifierPrefix ?? ''
  const id = prefix + (partial ? 'P:' : 'B:') + index.toString(16)
  const segment = digest === null ? prefix + 'S:' + index.toString(16) : null
  const chunk = segment && html !== undefined ? segmentHTML(options, index, context, html) : ''
  const args = JSON.stringify(details ? [id, segment, digest, styles, details] : [id, segment, digest, styles])
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return chunk + instruction(options, 'window.__rebitReveal1(...' + args + ')')
}

export type Writer = {
  pull?: boolean
  writableEnded?: boolean
  write?(data: string): boolean | void
  end(data?: string): unknown
  destroy?(reason: Error): unknown
  once?(event: string, listener: (e?: any) => void): unknown
  off?(event: string, listener: Function): unknown
}

// Render work and destination readiness are independent. In particular a
// caller may wait for onAllReady before attaching a Node writable.
export class Output {
  onFinish?: () => void
  private queue: string[] = []
  private writer?: Writer
  private closed = false
  private blocked = false
  private wrote = false
  private failed = false
  private error?: unknown
  private finished = false
  drain = () => {
    this.blocked = false
    this.flush()
  }
  private close = () => this.stop(new Error('The destination stream closed early.'))
  private fail = () => this.stop(new Error('The destination stream errored while writing data.'))
  constructor(private abort: (reason: unknown) => void) {}
  private cleanup() {
    this.onFinish?.()
    this.writer?.off?.('close', this.close)
    this.writer?.off?.('error', this.fail)
    this.writer?.off?.('drain', this.drain)
  }
  private stop(reason: unknown) {
    if (this.finished) return
    this.finished = true
    this.cleanup()
    this.queue = []
    this.abort(reason)
  }
  get attached() {
    return !!this.writer
  }
  pipe<T extends Writer>(writer: T) {
    if (this.writer) throw Error('React currently only supports piping to one writable stream.')
    this.writer = writer
    writer.once?.('error', this.fail)
    writer.once?.('close', this.close)
    this.flush()
    return writer
  }
  write(chunk: string) {
    if (chunk && !this.finished) this.queue.push(chunk)
    this.flush()
  }
  end() {
    this.closed = true
    this.flush()
  }
  destroy(error: unknown) {
    this.error = error
    this.failed = true
    this.flush()
  }
  private flush() {
    const dest = this.writer
    if (!dest || this.finished) return
    if (dest.writableEnded) return this.wrote ? this.close() : this.fail()
    if (this.failed) {
      this.finished = true
      dest.off?.('close', this.close)
      dest.off?.('drain', this.drain)
      dest.destroy?.(this.error as Error)
      return
    }
    if (this.blocked) return
    try {
      if (dest.write)
        while (this.queue.length) {
          this.wrote = true
          if (dest.write(this.queue.shift()!) === false && (dest.once || dest.pull)) {
            this.blocked = true
            dest.once?.('drain', this.drain)
            return
          }
        }
      if (this.closed) {
        this.finished = true
        this.cleanup()
        dest.end(this.queue.length ? this.queue.join('') : undefined)
        this.queue = []
      }
    } catch (error) {
      this.stop(error)
      dest.destroy?.(error as Error)
    }
  }
}
