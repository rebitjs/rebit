import { activeAction, assignAction, runAction, withAction, type ActionGroup } from './actions.js'
import { scheduleWork, requestPaint } from './scheduler.js'
import { transitionWork } from './transitions.js'
import { browserType, browserError, readPromise, type BrowserUsable } from './resources.js'
import { hidden, observe } from './visibility.js'
import { runtime, flushUpdates } from './runtime.js'
import {
  current,
  handleError,
  scope,
  slot,
  afterRender,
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
  throw Error(
    'Invalid hook call. Hooks can only be called inside of the body of a function component. This could happen for one of the following reasons:\n' +
      '1. You might have mismatching versions of React and the renderer (such as React DOM)\n' +
      '2. You might be breaking the Rules of Hooks\n' +
      '3. You might have more than one copy of React in the same app\n' +
      'See https://react.dev/link/invalid-hook-call for tips about how to debug and fix this problem.'
  )
}
export function useState<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>]
export function useState<T = undefined>(): [T | undefined, Dispatch<SetStateAction<T | undefined>>]
export function useState(initial?: any): [any, Dispatch<any>] {
  if (!current || current.classRender) invalidHook()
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
  return runtime.useState(initial)
}
export function useRef<T>(initial: T): RefObject<T>
export function useRef<T>(initial: T | null): RefObject<T | null>
export function useRef<T>(initial: T | undefined): RefObject<T | undefined>
export function useRef<T>(initial: T) {
  return slot(() => ({ current: initial }))
}
export function createRef<T = unknown>(): RefObject<T | null> {
  return { current: null }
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
  return a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
}
export function useMemo<T>(factory: () => T, deps?: DependencyList): T {
  const memo = slot<{ deps?: DependencyList; value?: T }>(() => ({}))
  if (!unchanged(deps, memo.deps)) {
    memo.value = factory()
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
  latest.current = fn
  return slot(
    () =>
      (...args: any[]) =>
        latest.current(...args)
  ) as T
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
      if (phase === 'passive') enqueue('passive', entry.cleanup)
      else entry.cleanup()
    })
    return entry
  })
  effect.create = create
  if (unchanged(deps, effect.deps)) return
  const version = ++effect.version
  effect.deps = deps
  afterRender(phase, () => {
    if (version === effect.version && !hidden(s.visibility)) runEffect(effect)
  })
}
function runEffect(effect: Effect) {
  const cleanup = effect.cleanup
  effect.cleanup = undefined
  cleanup?.()
  effect.active = true
  const result = effect.create!()
  if (typeof result === 'function') effect.cleanup = result
}
export function useEffect(create: EffectCallback, deps?: DependencyList) {
  schedule('passive', create, deps)
}
export function useLayoutEffect(create: EffectCallback, deps?: DependencyList) {
  schedule('layout', create, deps)
}
export function useInsertionEffect(create: EffectCallback, deps?: DependencyList) {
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
  const context: Context<T> = Object.assign(
    function Provider({ value, children }: { value: T; children?: Child }) {
      return renderProvider(context, { value, children })
    },
    {
      $$typeof: Symbol.for('react.context'),
      defaultValue,
      Provider: undefined as unknown as Context<T>,
      Consumer: ({ children }: { children: (value: T) => Child }): Child => children(useContext(context)),
    }
  )
  context.Provider = context
  Object.assign(context.Consumer, { $$typeof: Symbol.for('react.consumer'), _context: context })
  return context
}
export function useContext<T>(context: Context<T>): T {
  if (!current || current.classRender) invalidHook()
  return readContext(context)
}
export function readContext<T>(context: Context<T>): T {
  for (let s = scope().parent; s; s = s.parent)
    if (s.provider?.context === context) return s.provider.data.value
  return context.defaultValue
}

export function useSyncExternalStore<T>(
  subscribe: (notify: () => void) => () => void,
  getSnapshot: () => T,
  getServerSnapshot?: () => T
): T {
  const s = scope()
  if (s.root.server) {
    if (!getServerSnapshot) throw Error('A server snapshot is required during server rendering')
    return getServerSnapshot()
  }
  const [_, refresh] = useState(0)
  const value = s.root.hydrating && getServerSnapshot ? getServerSnapshot() : getSnapshot()
  const ref = useRef({ value, getSnapshot })
  ref.current = { value, getSnapshot }
  useLayoutEffect(() => {
    const check = () => {
      const current = ref.current
      if (!Object.is(current.value, current.getSnapshot())) refresh(n => n + 1)
    }
    const stop = subscribe(check)
    check()
    return stop
  }, [subscribe])
  return value
}

export function use<T>(resource: Context<T> | PromiseLike<T>): T
export function use(resource: BrowserUsable): void
export function use<T>(resource: Context<T> | PromiseLike<T> | BrowserUsable): T | void {
  if (isThenable(resource)) return readPromise(resource)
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
    slot(() => (action: Action) => {
      set(n => n + 1)
      runTransition(action, () => set(n => n - 1))
    }),
  ]
}
export function useDeferredValue<T>(value: T, initial?: T): T {
  const owner = scope()
  const state = slot(() => ({ value: initial === undefined ? value : initial, pending: false }))
  if (owner.root.server) return state.value
  // The background pass accepts its input even if it is a freshly allocated
  // object. Scheduling another effect on every identity change would loop.
  if (state.pending || owner.root.transitioning) {
    state.pending = false
    state.value = value
  } else if (!Object.is(state.value, value)) {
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
