import { checkHint } from './resource-warnings.js'
import { hint, type HintOptions as Options } from './head.js'
import { insertHint } from './client-head.js'
import { findDOMNode } from './components.js'
import { portalTargets } from './visibility.js'
import { browserType, type BrowserUsable } from './resources.js'
import { runtime, flushUpdates } from './runtime.js'
import { development } from './development.js'
import { committing, current, effectOwner } from './lifecycle.js'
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
  return {
    $$typeof: Symbol.for('react.portal'),
    key: key == null ? null : String(key),
    children,
    containerInfo: container,
    implementation: null,
  } as unknown as VNode
}
export function flushSync<T>(fn?: () => T): T {
  if (development && (committing || current || effectOwner)) {
    const source = current ?? effectOwner
    console.error('flushSync was called from inside a lifecycle method. React cannot flush when React is already rendering. Consider moving this call to a scheduler task or micro task.' +
      (source?.name ? '\n    at ' + source.name : ''))
  }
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
  if (development) checkHint(rel, url, options)
  const asset = hint(rel, url, options)
  if (asset) insertHint(asset)
}
export function prefetchDNS(href: string) {
  resource('dns-prefetch', href, development ? arguments[1] : undefined)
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
