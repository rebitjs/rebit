import { exotic, renderer } from './exotic.js'
import { scheduledRender, strictReplay } from './scheduler.js'
import { development, withStack, classWarning, validateClass, checkLifecycles, reportLifecycles } from './development.js'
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
  includeContinuous,
  deferUpdate,
  type DeferredWrites,
} from './runtime.js'
import {
  handleError,
  committing,
  onInterrupt,
  onYield,
  beginProfile,
  profileRoot,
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
import { useState, useContext, type Context } from './hooks.js'
import {
  jsx,
  staticChildren,
  Fragment,
  type Component as FunctionComponent,
  type ComponentClass,
  type Props,
  type Child,
} from './jsx-runtime.js'

export function memo<P extends Props>(
  component: FunctionComponent<P> | ComponentClass<P>,
  equal?: ((a: P, b: P) => boolean) | null
): FunctionComponent<P> {
  if (development && component == null)
    console.error('memo: The first argument must be a component. Instead received: ' + component)
  const wrapped = (props: P) =>
    (component as any).prototype?.isReactComponent
      ? jsx(component, props)
      : renderer(component)(props)
  wrapped[compare] = equal ?? shallowEqual
  wrapped.displayName = (component as any)?.displayName ?? component?.name
  return exotic({ $$typeof: Symbol.for('react.memo'), type: component, compare: equal ?? null }, wrapped, component)
}
export function forwardRef<T, P = {}>(
  render: (props: P, ref: Ref<T>) => Child
): FunctionComponent<P & { ref?: Ref<T> }> {
  if (development) {
    if ((render as any)?.$$typeof === Symbol.for('react.memo'))
      console.error('forwardRef requires a render function but received a `memo` component. Instead of forwardRef(memo(...)), use memo(forwardRef(...)).')
    else if (typeof render !== 'function')
      console.error('forwardRef requires a render function but was given ' + (render === null ? 'null' : typeof render) + '.')
    else if (render.length !== 0 && render.length !== 2)
      console.error('forwardRef render functions accept exactly two parameters: props and ref. ' +
        (render.length === 1 ? 'Did you forget to use the ref parameter?' : 'Any additional parameter will be undefined.'))
    if ((render as any)?.defaultProps != null)
      console.error('forwardRef render functions do not support defaultProps. Did you accidentally pass a React component?')
  }
  function ForwardRef({ ref, ...props }: P & { ref?: Ref<T> }) {
    return render(props as P, ref ?? null)
  }
  return exotic({ $$typeof: Symbol.for('react.forward_ref'), render }, ForwardRef, render)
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
if (development) {
  const advice = {
    replaceState: 'Refactor your code to use setState instead (see https://github.com/facebook/react/issues/3236).',
    isMounted: 'Instead, make sure to clean up subscriptions and pending requests in componentWillUnmount to prevent memory leaks.',
  }
  for (const [name, message] of Object.entries(advice))
    Object.defineProperty(Component.prototype, name, {
      configurable: true,
      get() { console.warn(name + '(...) is deprecated in plain JavaScript React classes. ' + message) },
    })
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
let warnedCallbacks: Set<string> | undefined
let warnedServerUpdates: WeakSet<Function> | undefined
let unmounting = false
function enqueueUpdate(component: object, update: Update) {
  const record = records.get(component)
  if (development && update.callback != null && typeof update.callback !== 'function') {
    const key = String(update.force) + String(update.callback)
    if (!warnedCallbacks?.has(key)) {
      ;(warnedCallbacks ??= new Set()).add(key)
      console.error('Expected the last optional `callback` argument to be a function. Instead received: %s.', update.callback)
    }
  }
  if (development && !record && current?.name === component.constructor.name) {
    const method = update.force ? 'forceUpdate' : 'setState'
    const name = current.name
    withStack(null, () => classWarning(component.constructor, "Can't call " + method + ' on a component that is not yet mounted. This is a no-op, but it might indicate a bug in your application. Instead, assign to `this.state` directly or define a `state = {};` class property with the desired state in the ' + name + ' component.'))
  }
  if (record) {
    if (record.owner.root.server && !record.preparing) {
      if (development) {
        const message = 'Can only update a mounting component. This usually means you called ' +
        (update.force ? 'forceUpdate' : 'setState') + '() outside componentWillMount() on the server. This is a no-op.\n\nPlease check the code for the ' + record.owner.name + ' component.'
        if (current) withStack(null, () => classWarning(component.constructor, message))
        else if (!warnedServerUpdates?.has(component.constructor)) {
          ;(warnedServerUpdates ??= new WeakSet()).add(component.constructor)
          console.error(message)
        }
      }
      return
    }
    if (development && unmounting && !record.mounted && !record.preparing && !current)
      withStack(null, () => classWarning(component.constructor,
        "Can't perform a React state update on a component that hasn't mounted yet. This indicates that you have a side-effect in your render function that asynchronously tries to update the component. Move this work to useEffect instead."))
    if (development && current?.classRender)
      classWarning(component.constructor, 'Cannot update during an existing state transition (such as within `render`). Render methods should be a pure function of props and state.')
    const key = deferredBatch(record.owner)
    if (key) {
      const queue: DeferredWrites<Update> = record.deferred ?? { waiting: 0, writes: [] }
      const apply = () => {
        if (--queue.waiting) return
        record.deferred = undefined
        const batch = queue.writes.slice()
        if ('base' in queue) batch.unshift({ update: queue.base, replace: true, force: false })
        record.updates.push(...batch)
        if (scheduledRender() && !committing) onInterrupt(() => {
          if (record.owner.disposed || record.deferred) return
          // renderClass has restored the consumed updates. Replay this batch
          // separately, preserving each callback on its own commit.
          record.updates = record.updates.filter(update => !batch.includes(update))
          record.deferred = queue
          queue.waiting++
          deferUpdate(key, record.owner, apply)
        })
        record.refresh()
      }
      deferUpdate(key, record.owner, apply)
      record.deferred = queue
      queue.waiting++
      queue.writes.push(update)
      return
    }
    if (!current) {
      record.owner.root.interrupt?.(record.owner)
      includeContinuous(record.owner)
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
  // State updates and boundary retries reuse the same element. Resolving
  // its props again would spuriously trigger componentWillReceiveProps.
  const resolved = slot<{ source?: Props; value?: Props }>(() => ({}))
  if (resolved.source === props) props = resolved.value!
  else {
    if (scheduledRender()) {
      const { source, value } = resolved
      onInterrupt(() => { resolved.source = source; resolved.value = value })
    }
    resolved.source = props
    if (Object.hasOwn(props, 'ref') || Type.defaultProps) {
      props = { ...props }
      delete props.ref
      for (const key in Type.defaultProps) if (props[key] === undefined) props[key] = Type.defaultProps[key]
    }
    resolved.value = props
  }
  const context = Type.contextType?.Provider
    ? useContext(Type.contextType)
    : Type.contextType && typeof Type.contextType === 'object'
      ? undefined
      : emptyContext
  const [, refresh] = useState(0)
  const record = slot<RecordState>(() => {
    if (development && owner.strict) new Type(props, context)
    let instance: any
    if (development) withStack('\n    at ' + owner.name, () => { instance = new Type(props, context) })
    else instance = new Type(props, context)
    if (development) {
      owner.stateNode = instance
      validateClass(Type, instance, props, !!owner.root.server)
    }
    instance.props = props
    instance.context = context
    if (development) {
      checkLifecycles(owner.root, Type, instance, !!owner.strict, !!owner.root.server)
      if (!owner.root.server) afterRender('layout', () => reportLifecycles(owner.root))
    }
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
          const previous = unmounting
          if (development) unmounting = true
          try { instance.componentWillUnmount?.() }
          finally { if (development) unmounting = previous }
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
    oldState = instance.state,
    oldContext = instance.context
  const version = ++record.version
  const errors = record.errors
  const recovering = !!errors
  let derived = false
  if (!owner.root.server && !owner.rewind) {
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
          else if (development) {
            const component = stack.match(/\bat ([^\s(]+)/)?.[1]
            reportError(() => console.error('%o\n\n%s\n\n%s\n', error,
              component ? 'The above error occurred in the <' + component + '> component.'
                : 'The above error occurred in one of your React components.',
              'React will try to recreate this component tree from scratch using the error boundary you provided, ' +
                (Type.displayName || Type.name || 'Anonymous') + '.'))
          } else reportError(() => console.error(error))
          instance.componentDidCatch?.(error, { componentStack: stack })
          if (development && !Type.getDerivedStateFromError && !record.updates.length) {
            const name = Type.displayName || Type.name || 'Anonymous'
            console.error(name + ': Error boundaries should implement getDerivedStateFromError(). ' +
              'In that method, return a state update to display an error message or fallback UI.\n    at ' + name)
          }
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
    if (development) classWarning(Type, owner.name + (mounted ? '.componentWillReceiveProps' : '.componentWillMount') +
      "(): Assigning directly to this.state is deprecated (except inside a component's constructor). Use setState instead.")
    record.updates.push({ update: instance.state, replace: true, force: false })
    instance.state = oldState
  }
  let next = oldState,
    force = false
  const pending = record.updates.splice(0)
  for (const job of pending) {
    if (development && owner.strict && typeof job.update === 'function') job.update.call(instance, next, props)
    const patch = typeof job.update === 'function' ? job.update.call(instance, next, props) : job.update
    if (job.replace) next = patch
    else if (patch != null) next = { ...next, ...patch }
    force ||= job.force
  }
  if (Type.getDerivedStateFromProps) {
    if (development && owner.strict) Type.getDerivedStateFromProps(props, next)
    const patch = Type.getDerivedStateFromProps(props, next)
    if (development && patch === undefined)
      classWarning(Type, owner.name + '.getDerivedStateFromProps(): A valid state object (or null) must be returned. You have returned undefined.')
    if (patch != null) next = { ...next, ...patch }
  }
  if (development && owner.strict && mounted && !force &&
    (oldProps !== props || oldState !== next || context !== instance.context))
    instance.shouldComponentUpdate?.(props, next, context)
  let decision = true
  const should =
    !mounted ||
    force ||
    ((oldProps !== props || oldState !== next || context !== instance.context) &&
      (instance.shouldComponentUpdate
        ? (decision = instance.shouldComponentUpdate(props, next, context))
        : !(instance instanceof PureComponent) ||
          !shallowEqual(oldProps, props) ||
          !shallowEqual(oldState, next))) ||
    context !== instance.context
  if (development && decision === undefined)
    classWarning(Type, owner.name + '.shouldComponentUpdate(): Returned undefined instead of a boolean value. Make sure to return true or false.')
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
  if (mounted && scheduledRender() && !owner.root.server) {
    const restore = () => {
      instance.props = oldProps
      instance.state = oldState
      instance.context = oldContext
    }
    // An event fired during a yield sees the last committed class instance.
    onYield(restore, () => {
      instance.props = props
      instance.state = next
      instance.context = context
    })
    onInterrupt(() => {
      restore()
      record.output = priorOutput
      record.updates.unshift(...pending)
      owner.rewind = undefined
    })
  }
  if (should) {
    owner.classRender = true
    try {
      if (development && owner.strict && !recovering) strictReplay(() => instance.render())
      record.output = recovering && !Type.getDerivedStateFromError ? null : instance.render()
    } finally {
      owner.classRender = false
      if (development && instance.props !== props)
        classWarning(Type, 'It looks like ' + owner.name + ' is reassigning its own `this.props` while rendering. This is not supported and can lead to confusing bugs.')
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
        if (development && snapshot === undefined)
          classWarning(Type, owner.name + '.getSnapshotBeforeUpdate(): A snapshot value (or null) must be returned. You have returned undefined.')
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
  if (development && current && !current.root.server) {
    current.strict = true
    if (!current.parent && current.container === current.root.container) current.replayMount = true
  }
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
    return staticChildren([jsx(Activity, { mode: 'hidden', children: state.committed }, owner.generation), fallback])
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
  return waiting ? staticChildren([main, fallback]) : main
}
export function lazy<P extends Props>(
  load: () => Promise<{ default: FunctionComponent<P> | ComponentClass<P> }>
): FunctionComponent<P> {
  const payload = { _status: -1, _result: load as any, ...(development ? { _ioInfo: null } : {}) }
  function initialize(state: typeof payload) {
    if (state._status === -1) {
      const start = state._result
      const promise = start()
      const settle = (status: number, result: unknown) => {
        if (state._status > 0) return
        state._status = status
        state._result = result
      }
      promise.then((module: unknown) => settle(1, module), (error: unknown) => settle(2, error))
      if (state._status === -1) settle(0, promise)
    }
    if (state._status === 1) return state._result.default
    throw state._result
  }
  const read = () => initialize(payload)
  const descriptor = { $$typeof: Symbol.for('react.lazy'), _payload: payload, _init: initialize,
    ...(development ? { _debugInfo: null } : {}) }
  Object.defineProperty(descriptor, lazyType, { value: read })
  const render = Object.assign((props: P) => jsx(read(), props), { [lazyType]: read })
  return exotic(descriptor, render)
}
// Production builds without profiling enabled render the subtree directly.
export function Profiler({ children, id, onRender }: ContainerProps & { id: string; onRender: Function }) {
  const start = development ? beginProfile : current?.root[profileRoot]
  if (start && current && !current.root.server) {
    if (development && typeof id !== 'string')
      console.error('Profiler must specify an "id" of type `string` as a prop. Received the type `' + typeof id + '` instead.')
    const profile = current.profile ??= { mounted: false, id, onRender, actual: 0, base: 0 }
    if (scheduledRender() && (profile.id !== id || profile.onRender !== onRender)) {
      const previous = { id: profile.id, onRender: profile.onRender }
      onInterrupt(() => Object.assign(profile, previous))
    }
    profile.id = id
    profile.onRender = onRender
    start(current)
  }
  return children
}
