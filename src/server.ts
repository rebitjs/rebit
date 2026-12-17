import { builtinName } from './builtins.js'
import { checkStylesheet } from './resource-warnings.js'
import { development, warnIterator, validateServerChildren, withStack } from './development.js'
import { validateKeys } from './jsx-runtime.js'
import { ServerActions } from './server-actions.js'
import { BrowserOnlyError, browserError, browserType, readPromise } from './resources.js'
import { Activity } from './visibility.js'
import { lazyType, invalidChild, iteratorFor, asArray } from './children.js'
import {
  Scope,
  current,
  renderFunction,
  resolveType,
  withOwner,
  withParent,
  enter,
  finish,
  isThenable,
  type Owner,
} from './lifecycle.js'
import { Fragment, unpack } from './elements.js'
import { renderClass, Suspense } from './components.js'
import { validateContent, voidTags } from './props.js'
import { version } from './react.js'
import { branch, descendant } from './tree-id.js'
import { hoist, type Resource } from './head.js'
import { Head } from './server-head.js'
import { escape, read, openTag, contentFor, bootstrap, type DocumentOptions } from './server-html.js'
import { ViewTransition } from './transitions.js'
import { completion, install, segmentHTML, Output, type Writer, type Styles, type ErrorDetails } from './server-stream.js'
import type { Child, Props } from './jsx-runtime.js'

export { version }
type Info = { componentStack: string }
type Options = DocumentOptions & {
  onError?: (error: any, info: Info) => unknown
  onBrowserBailout?: (error: Error, info: Info) => void
  signal?: AbortSignal
  namespaceURI?: string
  onAllReady?: () => void
  onShellReady?: () => void
  onShellError?: (error: unknown) => void
}

export type Postponed = {
  root?: boolean
  identifierPrefix?: string
  boundaries: { route: string; id: number }[]
}
type Mode = 'string' | 'static' | 'prerender' | 'stream' | 'resume'
type Context = {
  generator?: boolean
  path: string
  parent: string
  continuations?: number
  fallback?: boolean
  view?: Props
  entering?: boolean
  exiting?: boolean
  foreign: false | 'svg' | 'math'
  noscript: boolean
  selection?: unknown
  stack: string
}
type Part =
  | string
  | Part[]
  | Slot
  | { text: string }
  | { tag: string; open: string; children: Part }
  | Boundary

// Host tags and arrays can be arbitrarily nested. Traverse their parts
// in document order without recreating that depth on the print stack.
function* leaves(parts: Part[]) {
  const stack: Part[] = [parts]
  while (stack.length) {
    const part = stack.pop()!
    if (Array.isArray(part)) {
      for (let i = part.length - 1; i >= 0; i--) stack.push(part[i])
    } else yield part
  }
}
type Task = { parent: string; stack: string; rejected?: { reason: unknown }; retry: () => void }
class Slot {
  id = -1
  value?: Part
  sent = false
  constructor(readonly context: Context) {}
}
class Block {
  image = false
  slots: Slot[] = []
  route = ''
  postponed = false
  preamble = false
  content: Part = ''
  pending = new Set<Task>()
  children: Boundary[] = []
  resources: Resource[] = []
  failed = false
  reason?: unknown
  digest?: string
  declare details?: ErrorDetails
  ready(): boolean {
    if (this.failed) return true
    if (this.pending.size) return false
    for (const child of this.children) {
      if (!child.primary.failed && child.primary.ready()) continue
      if (!child.fallback.ready()) return false
    }
    return true
  }
}
class Boundary {
  primary = new Block()
  fallback = new Block()
  id = -1
  partial = false
  readonly styles: Styles = [[], []]
  constructor(readonly context: Context) {}
}
function frame(name: string, stack: string) {
  return name ? '\n    at ' + name + ' (server)' + stack : stack
}

class Render {
  private lifetime?: AbortController
  readonly head: Head
  readonly owner: Owner
  readonly shell = new Block()
  private pending = new Set<Boundary>()
  private work: Array<() => void> = []
  private depth = 0
  private hidden = ''
  readonly postponed: Postponed = { boundaries: [] }
  private serial = 0
  private forms: ServerActions
  private started = false
  private scheduled = false
  private notified = false
  private flushed = false
  private finished = false
  private aborting = false
  private abortReason?: unknown
  private html?: string
  private headTag?: string
  private headContent: Part = ''
  private bodyTag?: string
  private ending = ''
  readonly output = new Output(reason => this.abort(reason))
  constructor(
    readonly mode: Mode,
    readonly options: Options,
    readonly resumeState?: Postponed,
    readonly browser = false
  ) {
    this.postponed.identifierPrefix = options.identifierPrefix
    this.forms = new ServerActions(options)
    this.head = new Head(options)
    if (resumeState) this.head.beginStreaming()
    this.owner = {
      identifierPrefix: options.identifierPrefix,
      server: true,
      resource: asset => this.head.request(asset),
    }
  }
  private get sync() {
    return this.mode === 'static' || this.mode === 'string'
  }
  private fail(block: Block, error: unknown, stack: string, root = block === this.shell) {
    if (block.failed) return
    const info = { componentStack: stack }
    block.failed = true
    if (this.aborting && root && this.shell.pending.size && block === this.shell) {
      // Additional root tasks carry their own stacks.
      for (const task of block.pending) this.fail(new Block(), this.abortReason, task.stack, true)
    }
    block.pending.clear()
    if (error instanceof BrowserOnlyError) {
      if (!root) {
        this.options.onBrowserBailout?.(error, info)
        block.digest = ''
        block.reason = error
        return
      }
      const failure = browserError({ $$typeof: browserType, reason: error.cause as any }, true)
      if (error.stack) failure.stack = error.stack.replace(error.message, failure.message)
      error = failure
    }
    block.reason = error
    if (development && !root) {
      const suspended = isThenable(error)
      const prefix = 'Switched to client rendering because the server rendering ' +
        (this.aborting || suspended ? 'aborted due to' : 'errored') + ':\n\n'
      const message = suspended
        ? 'The server used "renderToString" which does not support Suspense. If you intended for this Suspense boundary to render the fallback content on the server consider throwing an Error somewhere within the Suspense boundary. If you intended to have the server wait for the suspended component please switch to "' + (this.browser ? 'renderToReadableStream' : 'renderToPipeableStream') + '" which supports Suspense on the server'
        : error instanceof Error ? error.message : String(error)
      block.details = [prefix + message, prefix + (error instanceof Error && error.stack || message), stack]
    }
    if (!isThenable(error)) {
      if (development && !this.sync && !this.options.onError && this.aborting)
        console.error(error)
      const digest = this.options.onError?.(error, info)
      if (typeof digest === 'string' && digest) block.digest = digest
    }
  }
  // Each suspended leaf owns a slot in its parent's output. Retrying the
  // leaf does not rerun siblings, reopen tags or lose the provider chain.
  private visit(input: any, block: Block, ctx: Context): Part {
    if (block.failed || this.finished) return ''
    // Unwind the renderer's own stack for deep trees. Do this between
    // components so a RangeError thrown by user code is still an error.
    if (this.depth >= 256) {
      // Bound infinitely recursive components even though we no longer
      // depend on the engine's stack limit. Siblings have separate budgets.
      const continuations = (ctx.continuations ?? 0) + 1
      if (continuations > 256) {
        this.fail(block, new RangeError('Maximum render depth exceeded'), ctx.stack)
        return ''
      }
      const parent = current
      const parts: Part[] = []
      const task: Task = {
        parent: ctx.parent,
        stack: ctx.stack,
        retry: () => {
          if (!block.pending.delete(task)) return
          parts.push(withParent(parent, () => this.visit(input, block, { ...ctx, continuations })))
        },
      }
      block.pending.add(task)
      this.work.push(task.retry)
      return parts
    }
    let stack = ctx.stack
    let scope: Scope | undefined
    const work = (): Part => {
      const v = unpack(read(input))
      if (v?.[lazyType]) return this.visit(v[lazyType](), block, ctx)
      if (v?.$$typeof === Symbol.for('react.context')) {
        for (let provider = current; provider; provider = provider.parent)
          if (provider.provider?.context === v) return this.visit(provider.provider!.data.value, block, ctx)
        return this.visit(v.defaultValue, block, ctx)
      }
      if (v == null || typeof v === 'boolean' || typeof v === 'function' || typeof v === 'symbol') return ''
      if (isThenable(v)) return this.visit(readPromise(v), block, ctx)
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint')
        return v === '' ? '' : { text: escape(v) }
      if (iteratorFor(v)) {
        const list = Array.isArray(v) ? v : asArray(v)
        if (development) {
          if (!ctx.generator && typeof v.next === 'function')
            warnIterator(ctx.parent || current?.name || 'Root', ctx.parent ? current?.name : undefined)
          validateKeys(list, ctx.parent)
        }
        return list.map((child, i) =>
          this.visit(child, block, { ...ctx, path: branch(ctx.path, list.length, i) })
        )
      }
      if (v.$$typeof === Symbol.for('react.portal'))
        throw Error(
          'Portals are not currently supported by the server renderer. Render them conditionally so that they only appear on the client render.'
        )
      const { props } = v
      const type = resolveType(v.type)
      if (type === Fragment) return this.visit(props.children, block, ctx)
      if (typeof type === 'function') {
        if (type === ViewTransition) {
          const view = { ...props }
          if (ctx.view?.name && !view.name) {
            view.name = ctx.view.name
            view.share ??= ctx.view.share
          }
          return this.visit(props.children, block, { ...ctx, view })
        }
        if (type === Activity && props.mode === 'hidden') return ''
        if (type === Suspense) {
          // A view wrapped around Suspense spans both sides of the boundary.
          // Give its fallback and primary host the same stable name.
          if (ctx.view && (!ctx.view.name || ctx.view.name === 'auto')) {
            const id = BigInt('0b' + (ctx.path || '0')).toString(32)
            ctx = {
              ...ctx,
              view: { ...ctx.view, name: '_' + (this.options.identifierPrefix ?? '') + 'R_' + id + '_' },
            }
          }
          const boundary = new Boundary(ctx)
          boundary.primary.route = block.route + '/' + block.children.length
          boundary.fallback.route = boundary.primary.route + 'f'
          block.children.push(boundary)
          const primary = () => {
            boundary.primary.content = this.visit(props.children, boundary.primary, {
              ...ctx,
              entering: !ctx.view,
              stack: frame('Suspense', ctx.stack),
            })
          }
          if (this.mode === 'prerender') {
            // Visit fallback siblings before descending into the primary
            // trees so a static request can stop at any complete shell.
            const parent = current
            this.work.push(() => withParent(parent, primary))
          } else primary()
          if (
            this.mode === 'prerender' ||
            boundary.primary.failed ||
            !boundary.primary.ready() ||
            this.outline(boundary)
          ) {
            boundary.fallback.content = this.visit(props.fallback, boundary.fallback, {
              ...ctx,
              fallback: true,
              exiting: !ctx.view,
              stack: frame('Suspense Fallback', ctx.stack),
            })
            if (boundary.fallback.failed) {
              block.failed = true
              block.reason = boundary.fallback.reason
              block.digest = boundary.fallback.digest
              if (development) block.details = boundary.fallback.details
              block.pending.clear()
            }
          }
          return boundary
        }
        const s = (scope ??= new Scope())
        if (development) s.debugOwner = v._owner
        s.name = typeof v.type === 'symbol' ? builtinName(v.type) : type.displayName || type.name
        stack = frame(development && type[lazyType] ? 'Lazy' : s.name ?? '', ctx.stack)
        s.path = ctx.path
        enter(s)
        s.promiseIndex = 0
        try {
          const output = type.prototype?.isReactComponent
            ? renderClass(type, props)
            : renderFunction(type, props, s)
          if (this.aborting && !ctx.fallback) throw this.abortReason
          const parentStack = development && type[lazyType] ? ctx.stack : stack
          return this.visit(output, block, { ...ctx, generator: development && type.constructor?.name === 'GeneratorFunction', stack: parentStack, path: descendant(ctx.path, !!s.idCount) })
        } finally {
          finish(s)
        }
      }
      if (typeof type !== 'string') throw invalidChild(v)
      stack = frame(type, ctx.stack)
      if (development && !ctx.foreign) {
        if (type === 'style' || type === 'link') checkStylesheet(type, props)
        if (/[A-Z]/.test(type) && !type.includes('-')) {
          let path = ''
          for (let source = v._owner?.debugOwner; source; source = source.debugOwner)
            if (source.name) path += '\n    at ' + source.name
          withStack(path, () => console.error('<' + type + ' /> is using incorrect casing. Use PascalCase for React components, or lowercase for HTML elements.\n    at ' + type + (v._owner?.name ? '\n    at ' + v._owner.name : '')))
        }
        if (type === 'title' || type === 'script') {
          const owner = current?.name ? '\n    at ' + current.name : null
          withStack(owner, () => validateServerChildren(type, props.children))
        }
      }
      if (!ctx.foreign && !ctx.noscript) {
        const asset = hoist(type, props)
        if (asset) {
          // Hoisted stylesheets are serialized later with rewritten props.
          // Validate while the original element still has its creator.
          if (development && type === 'link' && asset.props !== props) validateContent(type, props)
          if (asset.key?.startsWith('style:')) {
            this.head.discover(asset)
            block.resources.push(asset)
          } else if (block === this.shell || (!ctx.fallback && !asset.key && !this.flushed))
            this.head.add(asset)
          else block.resources.push(asset)
          return ''
        }
        if (type === 'img' && ctx.parent !== 'picture') {
          this.head.image(props)
          block.image = true
        }
      }
      const preamble = type === 'html' || type === 'head' || type === 'body'
      if (preamble) block.preamble = true
      let attributes = props
      if (ctx.view) {
        const view = ctx.view
        attributes = { ...props }
        const add = (mode: string) => {
          const variant = view[mode] ?? view.default ?? 'auto'
          const value = typeof variant === 'string' ? variant : (variant.default ?? 'auto')
          if (value !== 'none') attributes['vt-' + mode] = value
        }
        if (view.name && view.name !== 'auto') attributes['vt-name'] = view.name
        add('update')
        if (attributes['vt-name']) add('share')
        if (ctx.entering) add('enter')
        if (ctx.exiting) add('exit')
      }
      let fields = ''
      if (
        (type === 'form' && typeof props.action === 'function') ||
        ((type === 'button' || type === 'input') && typeof props.formAction === 'function')
      ) {
        const action = this.forms.encode(type, attributes)
        attributes = action.attrs
        fields = action.fields
      }
      const start = openTag(type, attributes, ctx.selection)
      if (voidTags.has(type)) return start + fields
      const children =
        contentFor(type, props) ??
        this.visit(props.children, block, {
          path: ctx.path,
          continuations: ctx.continuations,
          stack,
          parent: type,
          fallback: ctx.fallback,
          foreign: type === 'svg' || type === 'math' ? type : type === 'foreignObject' ? false : ctx.foreign,
          noscript: ctx.noscript || type === 'noscript',
          selection: type === 'select' ? read(props.value ?? props.defaultValue) : ctx.selection,
        })
      if (preamble) return { tag: type, open: start, children }
      if (fields && type === 'form') return [start + fields, children, '</form>']
      return [start, children, '</' + type + '>' + fields]
    }
    this.depth++
    try {
      return work()
    } catch (error) {
      if (!isThenable(error) || this.sync || this.aborting) {
        const interrupted = development && this.aborting && scope && isThenable(error)
        const creation = interrupted && input?._debugStack?.stack?.split('\n').find(
          (line: string) => line.trimStart().startsWith('at ' + scope?.debugOwner?.name + ' ('))
        if (creation) stack = stack.replace(' (server)', creation.slice(creation.indexOf(' (')))
        const report = () => this.fail(block, this.aborting && !ctx.fallback ? this.abortReason : error, stack)
        if (development && scope) {
          let path = ''
          if (interrupted && this.abortReason instanceof Error) {
            const caller = this.abortReason.stack?.split('\n').find(
              line => line.trimStart().startsWith('at ' + scope?.name + ' ('))
            if (caller) path = '\n' + caller
          }
          for (let source = scope.debugOwner; source; source = source.debugOwner)
            if (source.name) path += creation && source === scope.debugOwner
              ? '\n' + creation : '\n    at ' + source.name + ' (<anonymous>)'
          withStack(path, report)
        } else report()
        return ''
      }
      const parent = current
      const slot = new Slot(ctx)
      block.slots.push(slot)
      let retries = 0
      const wait = (thenable: PromiseLike<any>) => {
        const task: Task = {
          stack,
          parent: ctx.parent,
          retry: () => {
            if (this.finished || this.aborting || !block.pending.delete(task)) return
            try {
              if (++retries > 100) throw Error('Suspended render did not make progress.')
              slot.value = withOwner(this.owner, () => withParent(parent, work))
            } catch (error) {
              if (isThenable(error) && !this.aborting) wait(error)
              else this.fail(block, error, stack)
            }
            this.schedule()
          },
        }
        block.pending.add(task)
        let synchronous = true
        const resume = () => {
          try {
            task.retry()
          } catch (error) {
            this.fatal(error)
          }
        }
        const ping = () => {
          if (synchronous) queueMicrotask(resume)
          else resume()
        }
        thenable.then(ping, error => {
          task.rejected = { reason: error }
          ping()
        })
        synchronous = false
      }
      wait(error)
      return slot
    } finally {
      this.depth--
    }
  }
  private outline(boundary: Boundary) {
    if (this.mode !== 'stream' || boundary.primary.preamble) return false
    const block = boundary.primary
    if (boundary.context.view && block.image) return true
    if (
      this.flushed &&
      block.resources.some(r => this.head.requiresCSS(r)) &&
      block.children.some(child => !child.primary.ready())
    )
      return true
    const limit = this.options.progressiveChunkSize
    if (limit === undefined) return false
    const bytes = (value: Part): number => {
      if (typeof value === 'string') return new TextEncoder().encode(value).length
      if (Array.isArray(value)) {
        let total = 0
        for (const leaf of leaves(value)) total += bytes(leaf)
        return total
      }
      if ('text' in value) return bytes(value.text)
      if (value instanceof Slot) return value.value ? bytes(value.value) : 0
      if (value instanceof Boundary) return bytes(value.primary.content)
      return bytes(value.open) + bytes(value.children)
    }
    return bytes(block.content) > limit
  }
  private print(block: Block, part: Part = block.content, styles?: Styles, visible = true) {
    for (const asset of block.resources) {
      if (asset.key?.startsWith('style:')) {
        if (styles) this.head.dependency(asset, styles, visible)
      } else if (visible) this.head.add(asset)
      else if (asset.key) this.head.preload(asset)
    }
    let adjacent = false
    const emit = (part: Part): string => {
      if (!part) return ''
      if (typeof part === 'string') {
        adjacent = false
        return part
      }
      if (Array.isArray(part)) {
        let html = ''
        for (const leaf of leaves(part)) html += emit(leaf)
        return html
      }
      if (part instanceof Slot) {
        if (part.value === undefined) {
          adjacent = false
          if (part.id < 0) part.id = this.serial++
          return (
            '<template id="' +
            escape((this.options.identifierPrefix ?? '') + 'P:' + part.id.toString(16)) +
            '"></template>'
          )
        }
        let value = emit(part.value)
        if (adjacent && block !== this.shell && !this.flushed && this.mode === 'stream') {
          value += '<!-- -->'
          adjacent = false
        }
        return value
      }
      if ('text' in part) {
        const separator = adjacent && this.mode !== 'static' ? '<!-- -->' : ''
        adjacent = true
        return separator + part.text
      }
      adjacent = false
      if ('tag' in part) {
        if (part.tag === 'head') {
          this.headTag = part.open
          this.headContent = part.children
          return ''
        }
        if (part.tag === 'html') this.html = part.open
        else this.bodyTag = part.open
        return emit(part.children)
      }
      const { primary, fallback } = part
      if (!primary.postponed && primary.failed) {
        const value = this.print(fallback, fallback.content, styles, false)
        let attr = primary.digest === undefined ? '' : ' data-dgst="' + escape(primary.digest) + '"'
        if (development && primary.details) {
          const [message, trace, stack] = primary.details
          attr += ' data-msg="' + escape(message) + '" data-stck="' + escape(trace) + '" data-cstck="' + escape(stack) + '"'
        }
        return this.mode === 'static'
          ? value
          : '<!--$!--><template' + attr + '></template>' + value + '<!--/$-->'
      }
      if (!primary.postponed && primary.ready() && (!this.outline(part) || styles?.[0].length)) {
        const value = this.print(primary, primary.content, styles, visible)
        return this.mode === 'static' ? value : '<!--$-->' + value + '<!--/$-->'
      }
      part.id = this.serial++
      if (primary.postponed) this.postponed.boundaries.push({ route: primary.route, id: part.id })
      else {
        this.pending.add(part)
        for (const asset of primary.resources) if (asset.key) this.head.preload(asset)
      }
      const id = (this.options.identifierPrefix ?? '') + 'B:' + part.id.toString(16)
      return (
        '<!--$?--><template id="' +
        escape(id) +
        '"></template>' +
        this.print(fallback, fallback.content, styles, false) +
        '<!--/$-->'
      )
    }
    return emit(part)
  }
  private page() {
    const body = this.print(this.shell)
    const head = this.print(new Block(), this.headContent)
    const boot = this.sync ? { hints: '', scripts: '' } : bootstrap(this.options)
    let start = this.html ?? ''
    if (this.html && !this.sync) start = '<!DOCTYPE html>' + start
    const resources = this.head.flush(boot.hints)
    if (this.html || this.headTag) start += (this.headTag ?? '<head>') + resources + head + '</head>'
    else start += resources
    this.ending = (this.bodyTag ? '</body>' : '') + (this.html ? '</html>' : '')
    // A shell may contain fully parsed parts of suspended boundaries.
    // Send these as hidden segments after assigning all public boundary IDs.
    for (const boundary of this.pending) {
      const block = boundary.primary
      if (block.preamble) continue
      if (block.children.length || block.content instanceof Slot || !block.pending.size) {
        for (const child of block.children) {
          const alt = child.fallback
          if (
            !alt.ready() &&
            !child.primary.ready() &&
            !alt.children.length &&
            !(alt.content instanceof Slot)
          )
            this.hidden += segmentHTML(
              this.options,
              this.serial++,
              child.context.parent,
              this.print(alt, alt.content, undefined, false)
            )
        }
        continue
      }
      const value = this.print(block, block.content, undefined, false)
      if (!value.replace(/<template id="[^"]*"><\/template>/g, '')) continue
      boundary.partial = true
      this.hidden += segmentHTML(
        this.options,
        boundary.id,
        boundary.context.foreign || boundary.context.parent,
        value
      )
    }
    this.head.beginStreaming()
    return (
      start +
      (this.bodyTag ?? '') +
      body +
      (this.pending.size || this.postponed.boundaries.length ? install(this.options) : '') +
      (this.sync ? '' : this.forms.script()) +
      boot.scripts +
      this.hidden
    )
  }
  private replay() {
    const routes = new Map<string, Boundary>()
    function find(block: Block) {
      for (const b of block.children) {
        routes.set(b.primary.route, b)
        find(b.primary)
        find(b.fallback)
      }
    }
    find(this.shell)
    for (const entry of this.resumeState!.boundaries) {
      const match = routes.get(entry.route)
      if (!match) throw Error('The rendered Suspense tree does not match the prerender.')
      match.id = entry.id
      this.pending.add(match)
      this.serial = Math.max(this.serial, entry.id + 1)
    }
    return ''
  }
  private allReady(block: Block): boolean {
    if (block.failed) return true
    if (block.pending.size) return false
    return block.children.every(b => this.allReady(b.primary.failed ? b.fallback : b.primary))
  }
  // The shell can be ready before we know which document singletons to
  // open. Never serialize an alternative head/body that may be discarded.
  private pendingPreamble(block: Block): boolean {
    if (block.failed) return false
    if (block.preamble && !block.ready()) return true
    for (const task of block.pending) if (!task.parent || task.parent === 'html') return true
    for (const boundary of block.children) {
      if (boundary.context.parent && boundary.context.parent !== 'html') continue
      const { primary, fallback } = boundary
      if (this.pendingPreamble(primary.failed ? fallback : primary)) return true
    }
    return false
  }
  private schedule() {
    if (this.finished || this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      try {
        this.flush()
      } catch (error) {
        this.fatal(error)
      }
    })
  }
  attach<T extends Writer>(dest: T) {
    this.output.pipe(dest)
    if (this.notified && !this.flushed && !this.finished) this.flush()
    return dest
  }
  private drainWork() {
    if (!this.work.length) return
    withOwner(this.owner, () => {
      for (const run of this.work) run()
      this.work = []
    })
  }
  private flush() {
    if (this.finished) return
    this.drainWork()
    if (this.mode === 'resume' && this.shell.failed && this.resumeState) {
      this.flushed = true
      this.options.onShellReady?.()
      for (const { id } of this.resumeState.boundaries)
        this.output.write(completion(this.options, id, '', undefined, this.shell.digest, [[], []]))
      this.close()
      this.options.onAllReady?.()
      this.output.end()
      return
    }
    if (
      this.mode === 'prerender' &&
      this.aborting &&
      (this.shell.failed ||
        this.shell.children.some(b => b.primary.postponed && (!b.context.parent || b.primary.preamble)))
    ) {
      this.postponed.root = true
      this.flushed = true
      this.options.onShellReady?.()
      this.close()
      this.options.onAllReady?.()
      this.output.end()
      return
    }
    if (this.shell.failed) return this.fatal(this.shell.reason)
    if (!this.flushed) {
      if (!this.shell.ready() || (this.mode === 'prerender' && !this.allReady(this.shell))) return
      const wait = this.pendingPreamble(this.shell) || (!this.output.attached && !this.allReady(this.shell))
      if (!wait) {
        const page = this.resumeState ? this.replay() : this.page()
        this.flushed = true
        this.output.write(page)
        this.hidden = ''
      }
      if (!this.notified) {
        this.notified = true
        this.options.onShellReady?.()
      }
      if (wait) return
    }
    for (const boundary of this.pending) {
      const block = boundary.primary
      if (boundary.partial && !block.failed)
        for (const slot of block.slots) {
          if (slot.id < 0 || slot.sent || slot.value === undefined) continue
          slot.sent = true
          const part = this.print(new Block(), slot.value, boundary.styles)
          this.output.write(
            completion(
              this.options,
              slot.id,
              slot.context.foreign || slot.context.parent,
              part,
              null,
              [[], []],
              true
            )
          )
        }
      if (!block.ready()) continue
      this.pending.delete(boundary)
      const styles = boundary.styles
      let body: string | undefined
      if (!block.failed) {
        if (boundary.partial) {
          for (const asset of block.resources) {
            if (asset.key?.startsWith('style:')) this.head.dependency(asset, styles)
            else this.head.add(asset)
          }
        } else body = this.print(block, block.content, styles)
      }
      this.head.orderStyles(styles)
      const patch = completion(
        this.options,
        boundary.id,
        boundary.context.foreign || boundary.context.parent,
        body,
        block.failed ? block.digest : null,
        styles, false, development ? block.details : undefined
      )
      this.output.write(this.head.flush() + this.hidden + patch)
      this.hidden = ''
    }
    this.output.write(this.head.flush())
    if (!this.pending.size) {
      this.close()
      this.options.onAllReady?.()
      this.output.write(this.ending)
      this.output.end()
    }
  }
  private close() {
    this.finished = true
    if (this.sync || this.aborting || this.shell.failed) this.detach()
  }
  detach() {
    this.lifetime?.abort()
  }
  private fatal(error: unknown) {
    if (this.finished) return
    this.detach()
    this.close()
    if (!this.flushed) this.options.onShellError?.(error)
    this.output.destroy(error)
  }
  private cancel = () => this.abort(this.options.signal!.reason)
  abort(reason: unknown = new Error('The render was aborted by the server without a reason.')) {
    if (this.finished || this.aborting) return
    this.aborting = true
    if (
      this.flushed &&
      reason instanceof Error &&
      reason.message === 'The destination stream closed early.' &&
      this.allReady(this.shell)
    )
      this.options.onError?.(reason, { componentStack: '' })
    this.abortReason = (reason as any)?.$$typeof === browserType ? browserError(reason as any) : reason
    // Let promise rejections already in flight settle before assigning
    // cancellation reasons. An aborted task must never resume rendering.
    const finishAbort = () => {
      const abortBlock = (block: Block) => {
        const tasks = [...block.pending]
        block.pending.clear()
        for (const task of tasks) {
          const error = task.rejected ? task.rejected.reason : this.abortReason
          if (block.failed) {
            if (block === this.shell) this.fail(new Block(), error, task.stack, true)
          } else {
            this.fail(block, error, task.stack)
            if (this.mode === 'prerender' && block !== this.shell && !task.rejected) block.postponed = true
          }
        }
        for (const b of block.children) {
          if (
            block === this.shell &&
            block.failed &&
            b.primary.pending.size &&
            b.fallback.content === '' &&
            b.fallback.ready()
          ) {
            abortBlock(b.primary)
            this.fail(new Block(), this.abortReason, frame('Suspense Fallback', b.context.stack), true)
            continue
          }
          abortBlock(b.primary)
          if (b.primary.failed) abortBlock(b.fallback)
        }
      }
      if (!this.started) this.fail(this.shell, this.abortReason, '')
      else abortBlock(this.shell)
      try {
        this.flush()
      } catch (error) {
        this.fatal(error)
      }
    }
    const stop = () => {
      try {
        finishAbort()
      } catch (error) {
        this.fatal(error)
      }
    }
    if (this.shell.pending.size) queueMicrotask(stop)
    else queueMicrotask(() => queueMicrotask(stop))
  }

  start(node: Child) {
    this.started = true
    const signal = this.options.signal
    try {
      if (signal?.aborted) {
        this.aborting = true
        this.abortReason = signal.reason
        this.fail(this.shell, signal.reason, '')
      } else if (this.aborting) this.fail(this.shell, this.abortReason, '')
      else {
        if (signal) {
          this.lifetime = new AbortController()
          signal.addEventListener('abort', this.cancel, { once: true, signal: this.lifetime.signal })
        }
        const svg = this.options.namespaceURI === 'http://www.w3.org/2000/svg'
        this.shell.content = withOwner(this.owner, () =>
          this.visit(node, this.shell, {
            path: '',
            stack: '',
            parent: svg ? 'svg' : '',
            foreign: svg
              ? 'svg'
              : this.options.namespaceURI === 'http://www.w3.org/1998/Math/MathML'
                ? 'math'
                : false,
            noscript: false,
          })
        )
      }
      this.drainWork()
      if (this.sync) {
        if (this.shell.failed) throw this.shell.reason
        return this.page() + this.ending
      }
      try {
        this.head.headers()
      } catch (error) {
        this.options.onError?.(error, { componentStack: '' })
      }
      if (this.aborting && !this.shell.failed) return
      if (this.mode === 'stream' && !this.aborting) this.flush()
      else this.schedule()
    } catch (error) {
      if (this.sync && isThenable(error))
        throw Error(
          'A component suspended while responding to synchronous input. Wrap it in a Suspense boundary or use a streaming renderer.'
        )
      if (this.sync) throw error
      this.fatal(error)
    } finally {
      if (this.sync) this.close()
    }
  }
}

export function renderToString(node: Child, options: Options = {}, browser = false) {
  return new Render('string', options, undefined, browser).start(node)!
}
export function renderToStaticMarkup(node: Child, options: Options = {}) {
  return new Render('static', options).start(node)!
}
export function renderToPipeableStream(node: Child, options: Options = {}) {
  return pipeable(node, options)
}
export function resumeToPipeableStream(node: Child, state: Postponed, options: Options = {}) {
  return pipeable(
    node,
    { ...options, identifierPrefix: state.identifierPrefix },
    state.root ? undefined : state
  )
}
function pipeable(node: Child, options: Options, state?: Postponed) {
  const request = new Render(state ? 'resume' : 'stream', options, state)
  if (options.signal) {
    request.output.onFinish = () => request.detach()
  }
  queueMicrotask(() => request.start(node))
  return {
    pipe: <T extends Writer>(dest: T) => request.attach(dest),
    abort: (reason?: unknown) => request.abort(reason),
  }
}

function readable(node: Child, options: Options, mode: 'stream' | 'prerender' | 'resume', state?: Postponed) {
  return new Promise<ReadableStream<Uint8Array> & { allReady: Promise<void>; postponed?: Postponed }>(
    (resolve, reject) => {
      let ready!: () => void, fail!: (error: unknown) => void
      const allReady = new Promise<void>((res, rej) => {
        ready = res
        fail = rej
      })
      // A shell error can occur before the caller has access to allReady.
      allReady.catch(() => {})
      const request = new Render(
        mode,
        {
          ...options,
          onShellReady() {
            options.onShellReady?.()
            if (mode === 'prerender')
              Object.defineProperty(stream, 'postponed', {
                get() {
                  return request.postponed.root || request.postponed.boundaries.length
                    ? request.postponed
                    : undefined
                },
              })
            resolve(Object.assign(stream, { allReady }))
          },
          onShellError(error) {
            reject(error)
            options.onShellError?.(error)
          },
          onAllReady() {
            ready()
            options.onAllReady?.()
          },
        },
        state
      )
      const encoder = new TextEncoder()
      let cancelled = false
      const stream = new ReadableStream<Uint8Array>(
        {
          // A consumer awaiting allReady before its first read should receive
          // the finished tree in one pass, without fallback instructions.
          pull(controller) {
            if (request.output.attached) return request.output.drain()
            request.attach({
              pull: true,
              write(value) {
                if (!cancelled) controller.enqueue(encoder.encode(value))
                return false
              },
              end() {
                request.detach()
                if (!cancelled) controller.close()
              },
              destroy(error) {
                request.detach()
                fail(error)
                if (!cancelled) controller.error(error)
              },
            })
          },
          cancel(reason) {
            cancelled = true
            request.detach()
            request.abort(reason)
          },
        },
        { highWaterMark: 0 }
      )
      request.start(node)
    }
  )
}
export function renderToReadableStream(node: Child, options: Options = {}) {
  return readable(node, options, 'stream')
}
export function prerenderStream(node: Child, options: Options = {}, state?: Postponed) {
  return readable(
    node,
    state ? { ...options, identifierPrefix: state.identifierPrefix } : options,
    'prerender',
    state?.root ? undefined : state
  )
}
export function resume(node: Child, state: Postponed, options: Options = {}) {
  return readable(
    node,
    { ...options, identifierPrefix: state.identifierPrefix },
    state.root ? 'stream' : 'resume',
    state.root ? undefined : state
  )
}
export default {
  version,
  resume,
  resumeToPipeableStream,
  renderToString,
  renderToStaticMarkup,
  renderToReadableStream,
  renderToPipeableStream,
}
