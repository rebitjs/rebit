import { flushHydration } from './hydrate.js'
import { readContext } from './hooks.js'
export type { FragmentInstance } from './fragment.js'
import { current, inAct } from './lifecycle.js'
import { flushUpdates } from './runtime.js'
import { configureEvents } from './events.js'
import { configureScheduler, flushWork } from './scheduler.js'
import type { Child, Component as FunctionComponent, ComponentClass, VNode } from './jsx-runtime.js'
export type { JSX, Child, Key, VNode, ComponentClass } from './jsx-runtime.js'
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
export type ChangeEvent<T = Element> = Event & { currentTarget: T; target: T }
export type MouseEvent<T = Element> = globalThis.MouseEvent & { currentTarget: T }
export type FormEvent<T = Element> = Event & { currentTarget: T }
export { Fragment, createElement, cloneElement, isValidElement, Children } from './elements.js'
export * from './hooks.js'
export {
  Component,
  PureComponent,
  StrictMode,
  Suspense,
  Profiler,
  forwardRef,
  lazy,
  memo,
} from './components.js'
export {
  ViewTransition,
  addTransitionType,
  type ViewTransitionInstance,
  type ViewTransitionProps,
} from './transitions.js'
export { Activity } from './visibility.js'
export * as __COMPILER_RUNTIME from './compiler-runtime.js'

const cachedResult = Symbol('cached')
export function cache<T extends (...args: any[]) => any>(fn: T): T {
  return function (...args: any[]) {
    const store = current?.root.cache
    if (!store) return fn(...args)
    if (!store.has(fn)) store.set(fn, new Map())
    let entry = store.get(fn)!
    for (const arg of args) {
      if (!entry.has(arg)) entry.set(arg, new Map())
      entry = entry.get(arg)
    }
    if (!entry.has(cachedResult)) entry.set(cachedResult, fn(...args))
    return entry.get(cachedResult)
  } as T
}
export function cacheSignal() {
  if (!current?.root.server) return null
  return (current.root.controller ??= new AbortController()).signal
}
export function captureOwnerStack() {
  let stack = ''
  for (let s = current?.parent; s; s = s.parent) stack += '\n    at ' + (s.name || 'Anonymous')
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

export const version = '0.1.0'
export async function act<T>(fn: () => T | Promise<T>): Promise<T> {
  return inAct(async () => {
    const value = fn()
    const result = value && typeof (value as any).then === 'function' ? await value : value
    flushWork()
    flushHydration()
    flushUpdates(undefined, true)
    await Promise.resolve()
    flushWork()
    flushHydration()
    flushUpdates(undefined, true)
    return result as T
  })
}
