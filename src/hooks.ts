import { exotic } from './exotic.js'
import { checkHook, hookCallback, development } from './development.js'
import { activeAction, assignAction, runAction, withAction, type ActionGroup } from './actions.js'
import { scheduledRender, scheduleWork, requestPaint } from './scheduler.js'
import { transitionWork } from './transitions.js'
import { browserType, browserError, readPromise, type BrowserUsable } from './resources.js'
import { hidden, observe } from './visibility.js'
import { runtime, flushUpdates } from './runtime.js'
import {
  current,
  checkStore,
  handleError,
  onInterrupt,
  scope,
  slot,
  afterRender,
  replayMount,
  enqueue,
  nextId,
  attach,
  isThenable,
  type Phase,
  type Ref,
} from './lifecycle.js'
import type { Child } from './jsx-runtime.js'

export type SetStateAction<T> = T | ((previous: T) => T)
export type Dispatch<T> = (value: T) => void
export type DependencyList = readonly unknown[]
export type EffectCallback = () => void | (() => void)
export type RefObject<T> = { current: T }
export type { Ref }

function invalidHook(): never {
  const error = Error(
    'Invalid hook call. Hooks can only be called inside of the body of a function component. This could happen for one of the following reasons:\n' +
      '1. You might have mismatching versions of React and the renderer (such as React DOM)\n' +
      '2. You might be breaking the Rules of Hooks\n' +
      '3. You might have more than one copy of React in the same app\n' +
      'See https://react.dev/link/invalid-hook-call for tips about how to debug and fix this problem.'
  )
  if (development) console.error(error.message)
  throw error
}
export function useState<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>]
export function useState<T = undefined>(): [T | undefined, Dispatch<SetStateAction<T | undefined>>]
export function useState(initial?: any): [any, Dispatch<any>] {
  if (!current || current.classRender) invalidHook()
  if (development) {
    checkHook(current, 'useState')
    if (typeof initial === 'function') {
      const owner = current, initialize = initial
      initial = () => hookCallback(owner, initialize)
    }
  }
  if (current.root.server) {
    const owner = current
    const state = slot(() => {
      const pending: any[] = []
      return {
        value: typeof initial === 'function' ? initial() : initial,
        pending,
        dispatch(update: any) {
          if (current !== owner) return
          pending.push(update)
          owner.rerender = true
        },
      }
    })
    for (const update of state.pending.splice(0))
      state.value = typeof update === 'function' ? update(state.value) : update
    return [state.value, state.dispatch]
  }
  if (development && current.strict) {
    const [value, dispatch] = runtime.useState(typeof initial === 'function' ? () => {
      const first = initial()
      initial()
      return first
    } : initial)
    const send = slot(() => (update: any) => dispatch(typeof update === 'function' ? (prev: any) => {
      update(prev)
      return update(prev)
    } : update))
    return [value, send]
  }
  return runtime.useState(initial)
}
export function useRef<T>(initial: T): RefObject<T>
export function useRef<T>(initial: T | null): RefObject<T | null>
export function useRef<T>(initial: T | undefined): RefObject<T | undefined>
export function useRef<T>(initial: T) {
  if (development) checkHook(current, 'useRef')
  return slot(() => ({ current: initial }))
}
export function createRef<T = unknown>(): RefObject<T | null> {
  return development ? Object.seal({ current: null }) : { current: null }
}

export function useReducer<S, A extends [] | [any], I = S>(
  reducer: (state: S, ...args: A) => S,
  initial: I,
  init?: (initial: I) => S
): [S, (...args: A) => void] {
  const latest = useRef(reducer)
  latest.current = reducer
  const [state, set] = useState<S>(() => (init ? init(initial) : (initial as unknown as S)))
  const dispatch = slot(
    () =>
      (...args: A) =>
        set(prev => latest.current(prev, ...args))
  )
  return [state, dispatch]
}
function unchanged(a?: DependencyList, b?: DependencyList) {
  if (development && current?.refreshing && !current.repeating) return false
  return a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
}
export function useMemo<T>(factory: () => T, deps?: DependencyList): T {
  if (development) checkHook(current, 'useMemo')
  const memo = slot<{ deps?: DependencyList; value?: T }>(() => ({}))
  if (!unchanged(deps, memo.deps)) {
    if (scheduledRender()) {
      const previous = { value: memo.value, deps: memo.deps }
      onInterrupt(() => Object.assign(memo, previous))
    }
    memo.value = development && current ? hookCallback(current, factory) : factory()
    if (development && current?.strict && !current.repeating) hookCallback(current, factory)
    memo.deps = deps
  }
  return memo.value!
}
export function useCallback<T extends Function>(fn: T, deps: DependencyList): T {
  return useMemo(() => fn, deps)
}
function serverEvent(): never {
  throw Error("A function wrapped in useEffectEvent can't be called during rendering.")
}
export function useEffectEvent<T extends (...args: any[]) => any>(fn: T): T {
  if (current?.root.server) return serverEvent as unknown as T
  const latest = useRef(fn)
  afterRender('insertion', () => { latest.current = fn })
  return ((...args: any[]) => {
    if (current) serverEvent()
    return latest.current.apply(undefined, args)
  }) as T
}
export function useId() {
  return slot(() => nextId(scope()))
}
export function useDebugValue<T>(_value: T, _format?: (value: T) => unknown) {
  // Debug labels have no user-visible behavior in the production renderer.
}

type Effect = {
  create?: EffectCallback
  active?: boolean
  deps?: DependencyList
  cleanup?: () => void
  version: number
}
function schedule(phase: Phase, create: EffectCallback, deps?: DependencyList) {
  const s = scope()
  if (s.root.server) return
  const effect = slot<Effect>(() => {
    const entry: Effect = { version: 0 }
    const unsubscribe =
      s.visibility &&
      observe(s.visibility, () => {
        if (hidden(s.visibility)) {
          entry.active = false
          const stop = entry.cleanup
          entry.cleanup = undefined
          try {
            stop?.()
          } catch (error) {
            handleError(s, error)
          }
        } else if (!entry.active && entry.create) {
          enqueue(phase, () => {
            if (!s.disposed && !entry.active && !hidden(s.visibility)) runEffect(entry)
          })
        }
      })
    ;(s.disposers ??= []).push(() => {
      unsubscribe?.()
      if (!entry.cleanup) return
      // Replacement components render before the old layout effects detach.
      // Queue these with ref detachment in the same parent-to-child order.
      const cleanup = entry.cleanup
      enqueue(phase === 'passive' ? 'passiveCleanup' : 'insertion', () => {
        try { cleanup() } catch (error) { handleError(s, error) }
      })
    })
    return entry
  })
  if (scheduledRender()) {
    const { create, deps, version } = effect
    onInterrupt(() => Object.assign(effect, { create, deps, version }))
  }
  effect.create = create
  if (unchanged(deps, effect.deps)) return
  const version = ++effect.version
  effect.deps = deps
  if (effect.cleanup && phase !== 'insertion') {
    afterRender(phase === 'layout' ? 'layoutCleanup' : 'passiveCleanup', () => {
      if (version !== effect.version || hidden(s.visibility)) return
      const cleanup = effect.cleanup
      effect.cleanup = undefined
      cleanup?.()
    })
  }
  afterRender(phase, () => {
    if (version !== effect.version || hidden(s.visibility)) return
    const mounted = effect.active
    runEffect(effect)
    if (development && s.replayMount && !mounted && phase !== 'insertion') {
      replayMount(phase, () => {
        if (s.disposed || version !== effect.version) return
        const stop = effect.cleanup
        effect.cleanup = undefined
        stop?.()
      }, () => {
        if (!s.disposed && version === effect.version && !hidden(s.visibility)) runEffect(effect)
      })
    }
  })
}
function runEffect(effect: Effect) {
  const cleanup = effect.cleanup
  effect.cleanup = undefined
  cleanup?.()
  effect.active = true
  const create = effect.create!
  const result = create()
  if (typeof result === 'function') effect.cleanup = result
}
export function useEffect(create: EffectCallback, deps?: DependencyList) {
  if (development) checkHook(current, 'useEffect')
  schedule('passive', create, deps)
}
export function useLayoutEffect(create: EffectCallback, deps?: DependencyList) {
  if (development) checkHook(current, 'useLayoutEffect')
  schedule('layout', create, deps)
}
export function useInsertionEffect(create: EffectCallback, deps?: DependencyList) {
  if (development) checkHook(current, 'useInsertionEffect')
  schedule('insertion', create, deps)
}
export function useImperativeHandle<T, R extends T>(
  ref: Ref<T> | undefined,
  create: () => R,
  deps?: DependencyList
) {
  useLayoutEffect(() => (ref ? attach(ref, create()) : undefined), deps && [...deps, ref])
}

export interface Context<T> {
  (props: { value: T; children?: Child }): Child
  Provider: Context<T>
  Consumer: (props: { children: (value: T) => Child }) => Child
  displayName?: string
  defaultValue: T
}
export function renderProvider<T>(context: Context<T>, { value, children }: { value: T; children?: Child }) {
  const s = scope()
  if (!s.provider) s.provider = { context, data: s.root.server ? { value } : runtime.signal(value) }
  else s.provider.data.value = value
  return children
}
export function createContext<T>(defaultValue: T): Context<T> {
  const descriptor = {
    $$typeof: Symbol.for('react.context'),
    _currentValue: defaultValue, _currentValue2: defaultValue, _threadCount: 0,
    Provider: undefined, Consumer: undefined,
    ...(development ? { _currentRenderer: null, _currentRenderer2: null } : {}),
  }
  Object.defineProperty(descriptor, 'defaultValue', { value: defaultValue })
  const context = exotic(descriptor, function Provider({ value, children }: { value: T; children?: Child }): Child {
    return renderProvider(context, { value, children })
  }) as Context<T>
  context.Provider = context
  context.Consumer = exotic({ $$typeof: Symbol.for('react.consumer'), _context: context },
    function Consumer({ children }: { children: (value: T) => Child }) { return children(useContext(context)) })
  return context
}
export function useContext<T>(context: Context<T>): T {
  if (!current || current.classRender) invalidHook()
  return readContext(context)
}
export function readContext<T>(context: Context<T>): T {
  if (development) checkHook(current, 'readContext')
  for (let s = scope().parent; s; s = s.parent)
    if (s.provider?.context === context) return s.provider.data.value
  return Object.hasOwn(context, 'defaultValue') ? context.defaultValue : (context as any)._currentValue
}

function snapshotChanged<T>({ value, getSnapshot }: { value: T; getSnapshot: () => T }) {
  try { return !Object.is(value, getSnapshot()) }
  catch { return true } // Re-read during render, where a boundary can handle the exception.
}
export function useSyncExternalStore<T>(
  subscribe: (notify: () => void) => () => void,
  getSnapshot: () => T,
  getServerSnapshot?: () => T
): T {
  const s = scope()
  if ((s.root.server || s.root.hydrating) && !getServerSnapshot)
    throw Error('Missing getServerSnapshot, which is required for server-rendered content. Will revert to client rendering.')
  if (s.root.server) return getServerSnapshot!()
  const [_, refresh] = useState(0)
  const value = s.root.hydrating && getServerSnapshot ? getServerSnapshot() : getSnapshot()
  const read = { value, getSnapshot }
  const ref = useRef(read)
  if (scheduledRender() && !s.root.hydrating) checkStore(s, () => snapshotChanged(read))
  useEffect(() => {
    return subscribe(() => {
      if (snapshotChanged(ref.current)) refresh(n => n + 1)
    })
  }, [subscribe])
  // Notifications during a yield must still compare against the committed
  // snapshot. Also catch changes between render and subscription.
  useEffect(() => {
    ref.current = read
    if (snapshotChanged(read)) refresh(n => n + 1)
  }, [value, getSnapshot, subscribe])
  return value
}

export function use<T>(resource: Context<T> | PromiseLike<T>): T
export function use(resource: BrowserUsable): void
export function use<T>(resource: Context<T> | PromiseLike<T> | BrowserUsable): T | void {
  if (isThenable(resource)) {
    if (!current?.root.server) return readPromise(resource)
    const promises = (current.promises ??= [])
    const index = current.promiseIndex ?? 0
    current.promiseIndex = index + 1
    const original = (promises[index] ??= resource)
    // A replacement promise can reject even though the first result wins.
    if (original !== resource) resource.then(undefined, () => {})
    return readPromise(original)
  }
  if ('$$typeof' in resource && resource.$$typeof === browserType) {
    if (scope().root.server) throw browserError(resource)
    return
  }
  return useContext(resource as Context<T>)
}
type Action = () => void | PromiseLike<void>
export const inTransition = () => !!activeAction
function runTransition(action: Action, done: () => void) {
  runAction(() => {
    activeAction!.transition = true
    return activeAction!.navigation ? action() : transitionWork(action)
  }, done)
}
export function startTransition(action: Action) {
  runTransition(action, () => {})
}
export function useTransition(): [boolean, typeof startTransition] {
  const [pending, set] = useState(0)
  return [
    pending > 0,
    slot(() => {
      let group: ActionGroup | undefined
      return (action: Action) => {
        set(n => n + 1)
        // Overlapping actions share their pending and optimistic lifetime
        // even when a later request resolves first.
        withAction(group && !group.finished ? group : activeAction, () =>
          runTransition(() => {
            group = activeAction
            return action()
          }, () => set(n => n - 1))
        )
      }
    }),
  ]
}
export function useDeferredValue<T>(value: T, initial?: T): T {
  const owner = scope()
  const state = slot(() => ({ value: initial === undefined ? value : initial, pending: false }))
  if (owner.root.server) return state.value
  // The background pass accepts its input even if it is a freshly allocated
  // object. Scheduling another effect on every identity change would loop.
  if (scheduledRender()) {
    const previous = { ...state }
    onInterrupt(() => Object.assign(state, previous))
  }
  const action = owner.root.action
  if (owner.root.transitioning ||
    (scheduledRender() && (state.pending || (action?.transition && !action.finished)))) {
    state.pending = false
    state.value = value
  } else if (!state.pending && !Object.is(state.value, value)) {
    state.pending = true
    afterRender('passive', () =>
      scheduleWork(() => {
        if (!owner.disposed && state.pending) {
          owner.retry?.()
          flushUpdates()
          requestPaint()
        }
      })
    )
  }
  return state.value
}
export function useOptimistic<S, A = S>(state: S, reducer?: (prev: S, action: A) => S): [S, Dispatch<A>] {
  const owner = scope()
  const [actions, set] = useState<{ value: A }[]>([])
  const dispatch = slot(() => (action: A) => {
    if (current === owner) throw Error('Cannot update optimistic state while rendering.')
    const item = { value: action }
    set(list => [...list, item])
    const reset = () => set(list => list.filter(entry => entry !== item))
    if (activeAction) activeAction.after(reset)
    else queueMicrotask(reset)
  })
  return [
    actions.reduce<S>(
      (v, { value }) =>
        reducer ? reducer(v, value) : typeof value === 'function' ? value(v) : (value as unknown as S),
      state
    ),
    dispatch,
  ]
}
export function useActionState<S, A = void>(
  action: (state: S, payload: A) => S | Promise<S>,
  initial: S,
  _permalink?: string
): [S, Dispatch<A>, boolean] {
  const owner = scope()
  const store = slot(() => {
    type Entry = {
      action: typeof action
      payload: A
      group?: ActionGroup
      done: () => void
    }
    const queue: Entry[] = []
    let previous = initial
    const data = {
      action,
      value: initial,
      pending: false,
      failure: undefined as { reason: unknown } | undefined,
      dispatch(payload: A) {
        if (current === owner) throw Error('Cannot update action state while rendering.')
        if (data.failure || owner.disposed) return
        const group = activeAction
        if (group && !data.pending) {
          data.pending = true
          owner.retry?.()
        }
        // Capture the implementation at dispatch. The queue's accumulator
        // is private until the last result is available.
        return new Promise<void>(done => {
          queue.push({ action: data.action, payload, group, done })
          if (queue.length === 1) advance()
        })
      },
    }
    function advance() {
      const entry = queue[0]
      let result: S | Promise<S>
      try {
        result = withAction(entry.group, () => entry.action(previous, entry.payload))
        if (development && !entry.group && isThenable(result))
          console.error('An async function with useActionState was called outside of a transition. This is likely not what you intended (for example, isPending will not update correctly). Either call the returned function inside startTransition, or pass it to an `action` or `formAction` prop.')
      } catch (reason) {
        result = Promise.reject(reason)
      }
      Promise.resolve(result).then(
        value => {
          previous = value
          queue.shift()
          if (queue.length) advance()
          else publish(entry.group)
          entry.done()
        },
        reason => {
          data.failure = { reason }
          publish(entry.group)
          for (const queued of queue.splice(0)) queued.done()
        }
      )
    }
    function publish(group?: ActionGroup) {
      data.pending = false
      data.value = previous
      if (group && !group.finished) assignAction(owner.root, group)
      owner.retry?.()
    }
    return data
  })
  store.action = action
  if (store.failure) throw store.failure.reason
  return [store.value, store.dispatch, store.pending]
}
