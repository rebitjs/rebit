import { hint, type HintOptions as Options } from './head.js'
import { insertHint } from './client-head.js'
import { enableBubbling } from './events.js'
import { findDOMNode } from './components.js'
import { portalTargets } from './visibility.js'
import { browserType, type BrowserUsable } from './resources.js'
import { runtime, flushUpdates } from './runtime.js'
import { withAction } from './actions.js'
import { syncBatch } from './scheduler.js'
import { version } from './react.js'
import { resetForm, useFormStatus } from './forms.js'
import { useActionState as useFormState } from './hooks.js'
import type { Child, Key, VNode } from './jsx-runtime.js'

export { version, useFormStatus, useFormState }
export const __DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = { findDOMNode }
export function createPortal(
  children: Child,
  container: Element | DocumentFragment,
  key?: Key | null
): VNode {
  if (!container || ![1, 9, 11].includes(container.nodeType))
    throw Error('Target container is not a DOM element.')
  portalTargets.add(container)
  if (container.nodeType === 1) (container as HTMLElement).onclick ??= enableBubbling
  return {
    $$typeof: Symbol.for('react.portal'),
    type: container as any,
    props: { children },
    key: key == null ? null : String(key),
  }
}
export function flushSync<T>(fn?: () => T): T {
  return withAction(undefined, () => {
    let rendered = false
    try {
      return syncBatch(fn, () => {
        rendered = true
      })
    } finally {
      if (rendered || runtime.hasUpdates()) flushUpdates(undefined, true)
    }
  })
}
export function unstable_batchedUpdates<T, A extends unknown[]>(fn: (...args: A) => T, ...args: A): T {
  runtime.beginBatch()
  try {
    return fn(...args)
  } finally {
    runtime.endBatch()
  }
}
export function requestFormReset(form: HTMLFormElement) {
  resetForm(form)
}

function resource(rel: string, url: string, options?: Options) {
  const asset = hint(rel, url, options)
  if (asset) insertHint(asset)
}
export function prefetchDNS(href: string) {
  resource('dns-prefetch', href)
}
export function preconnect(href: string, options?: Options) {
  resource('preconnect', href, options)
}
export function preload(href: string, options: Options) {
  resource('preload', href, options)
}
export function preloadModule(href: string, options?: Options) {
  resource('modulepreload', href, options)
}
export function preinit(href: string, options: Options) {
  resource('preinit', href, options)
}
export function preinitModule(href: string, options?: Options) {
  resource('module', href, options)
}
export function browser(reason?: string | (() => unknown)): BrowserUsable {
  return { $$typeof: browserType, reason }
}
export default {
  browser,
  createPortal,
  flushSync,
  unstable_batchedUpdates,
  requestFormReset,
  preconnect,
  prefetchDNS,
  preload,
  preloadModule,
  preinit,
  preinitModule,
  version,
  useFormState,
  useFormStatus,
}
