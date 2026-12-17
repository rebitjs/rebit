import { waitForStyles } from './client-head.js'
import { renderBoundary } from './suspense.js'
import { Activity, hidden, observe } from './visibility.js'
import { enterBoundary } from './hydrate.js'
import { lazyType } from './children.js'
import {
  compare,
  shallowEqual,
  flushUpdates,
  deferredBatch,
  deferUpdate,
  type DeferredWrites,
} from './runtime.js'
import {
  handleError,
  reportError,
  enqueue,
  attach,
  scope,
  slot,
  afterRender,
  snapshot as captureSnapshot,
  type Ref,
  type Scope,
  current,
} from './lifecycle.js'
import { use, useState, useContext, type Context } from './hooks.js'
import {
  jsx,
  Fragment,
  type Component as FunctionComponent,
  type ComponentClass,
  type Props,
  type Child,
} from './jsx-runtime.js'

export function memo<P extends Props>(
  component: FunctionComponent<P> | ComponentClass<P>,
  equal: (a: P, b: P) => boolean = shallowEqual
): FunctionComponent<P> {
  const wrapped = (props: P) =>
    (component as any).prototype?.isReactComponent
      ? jsx(component, props)
      : (component as FunctionComponent<P>)(props)
  wrapped[compare] = equal
  wrapped.displayName = (component as any).displayName ?? component.name
  return wrapped
}
export function forwardRef<T, P = {}>(
  render: (props: P, ref: Ref<T>) => Child
): FunctionComponent<P & { ref?: Ref<T> }> {
  return function ForwardRef({ ref, ...props }) {
    return render(props as P, ref ?? null)
  }
}
interface Update {
  update: any
  callback?: () => void
  force: boolean
  replace?: boolean
}
export interface Component<P = {}, S = {}> {
  props: Readonly<P>
  state: Readonly<S>
  context: unknown
  refs: Record<string, unknown>
  setState<K extends keyof S>(
    update: Pick<S, K> | S | null | ((s: Readonly<S>, p: Readonly<P>) => Pick<S, K> | S | null),
    callback?: () => void
  ): void
  forceUpdate(callback?: () => void): void
  render(): Child
}
const updater = {
  enqueueReplaceState(component: object, update: any, callback?: () => void) {
    enqueueUpdate(component, { update, callback, force: false, replace: true })
  },
  enqueueSetState(component: object, update: any, callback?: () => void) {
    enqueueUpdate(component, { update, callback, force: false })
  },
  enqueueForceUpdate(component: object, callback?: () => void) {
    enqueueUpdate(component, { update: null, callback, force: true })
  },
  isMounted(component: object) {
    return !!records.get(component)?.mounted
  },
}
// Older transpilers call the base constructor with .apply(). create-react-class
// also copies the enumerable prototype methods into its own prototype.
export const Component: {
  new <P = {}, S = {}>(props: P, context?: unknown): Component<P, S>
  contextType?: Context<any>
  prototype: Component
} = function Component(this: any, props: Props, context?: unknown, queue = updater) {
  this.props = props
  this.context = context
  this.refs = {}
  this.updater = queue
} as any
Component.prototype.setState = function (this: any, update: any, callback?: () => void) {
  if (update != null && typeof update !== 'object' && typeof update !== 'function')
    throw Error('setState takes an object of state variables to update or a function.')
  this.updater.enqueueSetState(this, update, callback, 'setState')
}
Component.prototype.forceUpdate = function (this: any, callback?: () => void) {
  this.updater.enqueueForceUpdate(this, callback, 'forceUpdate')
}
export class PureComponent<P = {}, S = {}> extends Component<P, S> {}
type RecordState = {
  instance: any
  lookup?: () => Node | undefined
  updates: Update[]
  deferred?: DeferredWrites<Update>
  refresh: () => void
  owner: Scope
  mounted: boolean
  connected?: boolean
  unobserve?: () => void
  preparing?: boolean
  errors?: { error: unknown; stack: string }[]
  version: number
  recovery?: number
  output: Child
  ref?: Ref<any>
  detach?: () => void
}
const records = new WeakMap<object, RecordState>()
const emptyContext = Object.freeze({})
export function findDOMNode(instance: any) {
  if (instance == null) return null
  if (instance.nodeType === 1) return instance
  const record = records.get(instance)
  if (!record)
    throw Error(
      instance.render
        ? 'Unable to find node on an unmounted component.'
        : 'Argument appears to not be a ReactComponent. Keys: ' + Object.keys(instance).join(',')
    )
  return record.lookup?.() ?? null
}
function enqueueUpdate(component: object, update: Update) {
  const record = records.get(component)
  if (record) {
    const key = deferredBatch(record.owner)
    if (key) {
      const queue: DeferredWrites<Update> = record.deferred ?? { waiting: 0, writes: [] }
      deferUpdate(key, record.owner, () => {
        if (--queue.waiting) return
        record.deferred = undefined
        if ('base' in queue) record.updates.push({ update: queue.base, replace: true, force: false })
        for (const write of queue.writes) record.updates.push(write)
        record.refresh()
      })
      record.deferred = queue
      queue.waiting++
      queue.writes.push(update)
      return
    }
    const queue = record.deferred
    if (queue) {
      // Snapshot after earlier urgent writes, then replay each later patch
      // in submission order without calling its commit callback twice.
      if (!('base' in queue))
        record.updates.push({
          update(previous: unknown) {
            if (!('base' in queue)) queue.base = previous
            return null
          },
          force: false,
        })
      queue.writes.push({ ...update, callback: undefined })
    }
    record.updates.push(update)
    if (record.preparing) return
    // Class updates from render or componentWillUpdate belong to the next
    // commit. A function component's render-phase restart would drop them.
    if (current === record.owner) afterRender('layout', record.refresh)
    else record.refresh()
  }
}
export function renderClass(Type: any, props: Props) {
  const owner = scope()
  const ref = props.ref
  if (Object.hasOwn(props, 'ref')) {
    props = { ...props }
    delete props.ref
  }
  const context = Type.contextType?.Provider
    ? useContext(Type.contextType)
    : Type.contextType && typeof Type.contextType === 'object'
      ? undefined
      : emptyContext
  const [, refresh] = useState(0)
  const record = slot<RecordState>(() => {
    const instance = new Type(props, context)
    instance.props = props
    instance.context = context
    instance.updater = updater
    if (instance.state === undefined) instance.state = null
    const r: RecordState = {
      instance,
      lookup: owner.lookup,
      updates: [],
      owner,
      mounted: false,
      version: 0,
      output: null,
      refresh: () => refresh(n => n + 1),
    }
    records.set(instance, r)
    if (!owner.root.server) {
      const disconnect = () => {
        if (!r.connected) return
        r.connected = false
        try {
          r.detach?.()
          r.detach = undefined
          instance.componentWillUnmount?.()
        } catch (error) {
          handleError(owner, error)
        }
      }
      const visibility = owner.visibility
      if (visibility)
        r.unobserve = observe(visibility, () => {
          if (hidden(visibility)) disconnect()
          else
            enqueue('layout', () => {
              if (owner.disposed || r.connected || hidden(visibility)) return
              try {
                r.connected = r.mounted = true
                instance.componentDidMount?.()
                if (r.ref) r.detach = attach(r.ref, instance)
              } catch (error) {
                handleError(owner, error)
              }
            })
        })
      ;(owner.disposers ??= []).push(() => {
        r.unobserve?.()
        enqueue('insertion', () => {
          disconnect()
          records.delete(instance)
        })
      })
    }
    return r
  })
  const { instance, mounted } = record
  const oldProps = instance.props,
    oldState = instance.state
  const version = ++record.version
  const errors = record.errors
  const recovering = !!errors
  let derived = false
  if (!owner.root.server && !owner.rewind) {
    const oldContext = instance.context
    const oldOutput = record.output
    const updates = record.updates.slice()
    owner.rewind = () => {
      record.version++
      record.errors = undefined
      owner.failedRender = false
      if (!mounted) {
        record.unobserve?.()
        records.delete(instance)
        owner.slots = undefined
        owner.disposers = undefined
      } else {
        instance.props = oldProps
        instance.state = oldState
        instance.context = oldContext
        record.output = oldOutput
        record.updates = updates
      }
    }
  }
  if (errors) {
    record.errors = undefined
    owner.handling = true
    owner.failedRender = false
    for (const { error, stack } of errors) {
      const update = Type.getDerivedStateFromError?.(error)
      derived ||= update != null
      record.updates.push({
        update,
        force: true,
        callback: () => {
          if (owner.root.onCaughtError)
            reportError(() =>
              owner.root.onCaughtError!(error, { componentStack: stack, errorBoundary: instance })
            )
          else reportError(() => console.error(error))
          instance.componentDidCatch?.(error, { componentStack: stack })
        },
      })
    }
  }
  const legacy = !Type.getDerivedStateFromProps && !instance.getSnapshotBeforeUpdate
  record.preparing = true
  try {
    if (legacy && !mounted && (!recovering || derived)) {
      instance.componentWillMount?.()
      instance.UNSAFE_componentWillMount?.()
    } else if (legacy && (oldProps !== props || instance.context !== context)) {
      instance.componentWillReceiveProps?.(props, context)
      instance.UNSAFE_componentWillReceiveProps?.(props, context)
    }
  } finally {
    record.preparing = false
  }
  if (instance.state !== oldState) {
    record.updates.push({ update: instance.state, replace: true, force: false })
    instance.state = oldState
  }
  let next = oldState,
    force = false
  const pending = record.updates.splice(0)
  for (const job of pending) {
    const patch = typeof job.update === 'function' ? job.update.call(instance, next, props) : job.update
    if (job.replace) next = patch
    else if (patch != null) next = { ...next, ...patch }
    force ||= job.force
  }
  if (Type.getDerivedStateFromProps) {
    const patch = Type.getDerivedStateFromProps(props, next)
    if (patch != null) next = { ...next, ...patch }
  }
  const should =
    !mounted ||
    force ||
    ((oldProps !== props || oldState !== next || context !== instance.context) &&
      (instance.shouldComponentUpdate
        ? instance.shouldComponentUpdate(props, next, context)
        : !(instance instanceof PureComponent) ||
          !shallowEqual(oldProps, props) ||
          !shallowEqual(oldState, next))) ||
    context !== instance.context
  if (mounted && should && legacy) {
    instance.componentWillUpdate?.(props, next, context)
    instance.UNSAFE_componentWillUpdate?.(props, next, context)
  }
  instance.props = props
  instance.state = next
  instance.context = context
  if (!recovering && (Type.getDerivedStateFromError || instance.componentDidCatch)) {
    owner.capture = (error, stack, render, preview) => {
      owner.failedRender = render
      owner.preview = preview
      ;(record.errors ??= []).push({ error, stack })
      owner.retry?.()
    }
  }
  const priorOutput = record.output
  if (should) {
    owner.classRender = true
    try {
      record.output = recovering && !Type.getDerivedStateFromError ? null : instance.render()
    } finally {
      owner.classRender = false
    }
  }
  if (recovering) {
    owner.failedRender = false
    if (!owner.preview && !owner.root.hydratable) record.recovery = (record.recovery ?? 0) + 1
    if (owner.root.hydratable) {
      const cancel = waitForStyles(owner.container!, record.output, () => {
        if (owner.disposed) return
        record.refresh()
        flushUpdates()
      })
      if (cancel) {
        ;(owner.disposers ??= []).push(cancel)
        return priorOutput
      }
    }
  }
  let snapshot: unknown
  if (should && mounted && instance.getSnapshotBeforeUpdate) {
    captureSnapshot(() => {
      try {
        snapshot = instance.getSnapshotBeforeUpdate(oldProps, oldState)
      } catch (error) {
        handleError(owner, error)
      }
    })
  }
  if (ref !== record.ref && record.detach) afterRender('insertion', record.detach)
  afterRender('layout', () => {
    if (version !== record.version) return
    owner.rewind = undefined
    if (hidden(owner.visibility)) {
      record.ref = ref
      return
    }
    const reconnect = !record.connected
    record.connected = record.mounted = true
    if (reconnect) instance.componentDidMount?.()
    else if (should) instance.componentDidUpdate?.(oldProps, oldState, snapshot)
    for (const job of pending) {
      if (job.callback != null && typeof job.callback !== 'function')
        throw Error(
          'Invalid argument passed as callback. Expected a function. Instead received: ' +
            String(job.callback)
        )
      job.callback?.call(instance)
    }
    if (reconnect || ref !== record.ref) {
      record.ref = ref
      record.detach = ref ? attach(ref, instance) : undefined
    }
  })
  return record.recovery ? jsx(Fragment, { children: record.output }, record.recovery) : record.output
}
Object.defineProperty(Component.prototype, 'isReactComponent', { value: { renderClass }, enumerable: true })
Object.defineProperty(PureComponent.prototype, 'isPureReactComponent', { value: true })

type ContainerProps = { children?: Child }
export function StrictMode({ children }: ContainerProps) {
  return children
}
export function Suspense({ children, fallback }: ContainerProps & { fallback?: Child }) {
  const owner = scope()
  if (enterBoundary(owner)) return null
  const [, refresh] = useState(0)
  const state = slot(() => ({
    committed: undefined as Child,
    styled: undefined as Child,
    cancel: undefined as (() => void) | undefined,
    children,
    pending: new Map<PromiseLike<unknown>, Set<() => void>>(),
  }))
  if (!owner.root.server && !owner.root.hydrating && state.styled !== children) {
    state.cancel?.()
    state.styled = children
    state.cancel = waitForStyles(
      owner.container!,
      children,
      () => {
        state.cancel = undefined
        if (owner.disposed) return
        refresh(n => n + 1)
        flushUpdates()
      },
      false
    )
    if (state.cancel) (owner.disposers ??= []).push(state.cancel)
  }
  if (state.cancel) {
    if (state.committed === undefined) return fallback
    if (!owner.root.hydratable) return renderBoundary(owner, state.committed, fallback, true)
    return [jsx(Activity, { mode: 'hidden', children: state.committed }, owner.generation), fallback]
  }
  state.committed = children
  if (!owner.root.hydratable) return renderBoundary(owner, children, fallback)
  const waiting = state.pending.size > 0
  // Keep the mounted fallback through a retry. The replacement children
  // may themselves suspend, in which case their promises replace the old set.
  if (state.children !== children) {
    state.children = children
    state.pending.clear()
    if (waiting)
      afterRender('insertion', () => {
        if (!state.pending.size) refresh(n => n + 1)
      })
  }
  owner.suspend = (promise, retry) => {
    const existing = state.pending.get(promise)
    if (existing) {
      if (retry) existing.add(retry)
      return
    }
    const listeners = new Set<() => void>()
    if (retry) listeners.add(retry)
    state.pending.set(promise, listeners)
    if (!waiting && state.pending.size === 1) {
      refresh(n => n + 1)
      // Give the hidden tree a prerender pass after mounting the fallback.
      if (!owner.generation) retry?.()
    }
    const resolve = () => {
      if (state.pending.get(promise) !== listeners || owner.disposed) return
      state.pending.delete(promise)
      for (const resume of listeners) resume()
      if (!state.pending.size) refresh(n => n + 1)
    }
    promise.then(resolve, resolve)
  }
  if (waiting && owner.generation) return fallback
  const main = jsx(Activity, { mode: waiting ? 'hidden' : 'visible', children }, owner.generation)
  return waiting ? [main, fallback] : main
}
export function lazy<P extends Props>(
  load: () => Promise<{ default: FunctionComponent<P> | ComponentClass<P> }>
): FunctionComponent<P> {
  let module: ReturnType<typeof load> | undefined
  const read = () => use((module ??= load())).default
  return Object.assign((props: P) => jsx(read(), props), { [lazyType]: read })
}
// Production builds without profiling enabled render the subtree directly.
export function Profiler({ children }: ContainerProps & { id: string; onRender: Function }) {
  return children
}
