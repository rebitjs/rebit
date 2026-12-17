import { development, diagnosticStack } from './development.js'
import { flushHydration } from './hydrate.js'
import { readContext } from './hooks.js'
export type { FragmentInstance } from './fragment.js'
import { current, startAct, actRevision } from './lifecycle.js'
import { flushUpdates } from './runtime.js'
import { configureEvents } from './events.js'
import { configureScheduler, flushWork, scheduleTask } from './scheduler.js'
import type { SyntheticEvent, Child, Component as FunctionComponent, ComponentClass, VNode } from './jsx-runtime.js'
export type { JSX, SyntheticEvent, Child, Key, VNode, ComponentClass } from './jsx-runtime.js'
export type { FunctionComponent }
export type FC<P = {}> = FunctionComponent<P>
export type ReactNode = Child
export type ReactElement = VNode
export type PropsWithChildren<P = unknown> = P & { children?: Child }
export type ComponentType<P = {}> = FunctionComponent<P> | ComponentClass<P>
export type ComponentProps<T> =
  T extends ComponentType<infer P>
    ? P
    : T extends keyof import('./jsx-runtime.js').JSX.IntrinsicElements
      ? import('./jsx-runtime.js').JSX.IntrinsicElements[T]
      : never
export type CSSProperties = Record<string, string | number | undefined>
export type ChangeEvent<T = Element> = SyntheticEvent<T> & { target: T }
export type CompositionEvent<T = Element> = SyntheticEvent<T, globalThis.CompositionEvent>
export type MouseEvent<T = Element> = SyntheticEvent<T, globalThis.MouseEvent>
export type FormEvent<T = Element> = SyntheticEvent<T>
export { Fragment, createElement, cloneElement, isValidElement, Children } from './elements.js'
export type * from './hooks.js'
export {
  createContext, createRef, startTransition, use, useActionState, useCallback, useContext,
  useDebugValue, useDeferredValue, useEffect, useEffectEvent, useId, useImperativeHandle,
  useInsertionEffect, useLayoutEffect, useMemo, useOptimistic, useReducer, useRef, useState,
  useSyncExternalStore, useTransition,
} from './hooks.js'
export {
  Component,
  PureComponent,
  forwardRef,
  lazy,
  memo,
} from './components.js'
export {
  addTransitionType,
  type ViewTransitionInstance,
  type ViewTransitionProps,
} from './transitions.js'
export {
  ActivityType as Activity,
  StrictModeType as StrictMode,
  SuspenseType as Suspense,
  ProfilerType as Profiler,
  ViewTransitionType as ViewTransition,
} from './builtins.js'
export * as __COMPILER_RUNTIME from './compiler-runtime.js'

// The ordinary React entry has no Flight request cache. Promise identity
// across suspended SSR retries belongs to use(), scoped to the component.
export function cache<T extends (...args: any[]) => any>(fn: T): T {
  return function (...args: any[]) {
    return fn(...args)
  } as T
}
export function cacheSignal(): AbortSignal | null {
  return null
}
export const captureOwnerStack = development ? ownerStack : undefined
function ownerStack() {
  if (development && diagnosticStack !== undefined) return diagnosticStack
  let stack = ''
  for (let s = current?.debugOwner === undefined ? current?.parent : current.debugOwner; s;
    s = s.debugOwner === undefined ? s.parent : s.debugOwner)
    if (s.name !== 'StrictMode') stack += '\n    at ' + (s.name || 'Anonymous') + ' (<anonymous>)'
  return current ? stack : null
}

const resources = new WeakMap<object, Map<Function, any>>()
export const __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = {
  configureScheduler,
  configureEvents,
  get A() {
    if (!current) return null
    const owner = current.root
    return {
      ...(development ? { getOwner: () => current ?? null } : {}),
      getCacheForType<T>(factory: () => T): T {
        let cache = resources.get(owner)
        if (!cache) resources.set(owner, (cache = new Map()))
        if (!cache.has(factory)) cache.set(factory, factory())
        return cache.get(factory)
      },
      cacheSignal,
    }
  },
  get H() {
    return current ? { readContext } : null
  },
}

export const version = '19.3.1'
function flushAct() {
  flushWork()
  flushHydration()
  flushUpdates(undefined, true)
}
async function flushAsyncAct() {
  let revision
  do {
    revision = actRevision
    await new Promise<void>(scheduleTask)
    flushAct()
  } while (revision !== actRevision)
}
let continuation: Promise<void> | undefined
function finishSyncAct() {
  if (!continuation) {
    const scope = startAct()
    continuation = flushAsyncAct().finally(() => {
      continuation = undefined
      scope.finish()
    })
  }
  return continuation
}
let missedAwait = false
function observeAct<T>(wait: () => Promise<T>, async: boolean): Promise<T> {
  let pending: Promise<T> | undefined
  const get = () => pending ??= wait()
  if (async) Promise.resolve().then(() => Promise.resolve()).then(() => {
    if (!pending && !missedAwait) {
      missedAwait = true
      console.error('You called act(async () => ...) without await. This could lead to unexpected testing behaviour, interleaving multiple act calls and mixing their scopes. You should - await act(async () => ...);')
    }
  })
  // Await assimilates a thenable through its then method. A native Promise
  // would bypass this observation and flush even for synchronous callers.
  return {
    then(resolve, reject) { return get().then(resolve, reject) },
    catch(reject) { return get().catch(reject) },
    finally(done) { return get().finally(done) },
    [Symbol.toStringTag]: 'Promise',
  } as Promise<T>
}
export const act = development ? actInDevelopment : undefined
function actInDevelopment<T>(fn: () => T | Promise<T>): Promise<T> {
  const scope = startAct()
  try {
    const value = fn()
    if (value && typeof (value as any).then === 'function') {
      const result = Promise.resolve(value).then(async resolved => {
        if (scope.outermost) {
          flushAct()
          await flushAsyncAct()
        }
        return resolved as T
      }).finally(scope.finish)
      return observeAct(() => result, true)
    }
    const outer = scope.outermost
    if (outer) flushAct()
    scope.finish()
    return observeAct(async () => {
      if (outer) await finishSyncAct()
      return value as T
    }, false)
  } catch (error) {
    scope.finish()
    throw error
  }
}
