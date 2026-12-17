import { inTransition } from './hooks.js'
import { assignAction, activeAction } from './actions.js'
import { waitForStyles } from './client-head.js'
import { listenEvents } from './events.js'
import { deferRender } from './transitions.js'
import { runtime } from './runtime.js'
import { hydrate, queueRetry } from './hydrate.js'
import { commit, withOwner, replayChildren, type Owner, type RootOptions } from './lifecycle.js'
import { scheduleWork, scheduleRoot, cancelRoot } from './scheduler.js'
import { unpack } from './elements.js'
import { position } from './tree-id.js'
import type { Child } from './jsx-runtime.js'

export { version } from './react.js'
export type { RootOptions }
export interface Root {
  render(children: Child): void
  unmount(): void
}
export type Container = Element | DocumentFragment | Document
function makeRoot(container: Container, options: RootOptions, hydratable: boolean) {
  if (!container || ![1, 9, 11].includes(container.nodeType))
    throw Error('Target container is not a DOM element.')
  const owner: Owner = { ...options, hydratable, container }
  let root: Root = runtime.createRoot(container)
  owner.clearFailedTree = () => root.render(null)
  let revision = 0
  let urgent = 0
  let closed = false
  function reset() {
    root.unmount()
    root = runtime.createRoot(container)
  }
  function flush() {
    runtime.flushSync()
    commit()
  }
  const stopEvents = listenEvents(container, flush)
  let initial = hydratable
  let cancel: (() => void) | undefined
  return {
    render(children: Child) {
      if (closed) throw Error('Cannot update an unmounted root.')
      owner.interrupt?.()
      const version = ++revision
      const transition = inTransition() && !initial
      const action = activeAction
      if (!transition) urgent = version
      owner.revision = (owner.revision ?? 0) + 1
      const render = (): void =>
        withOwner(owner, () => {
          if (initial) {
            initial = false
            hydrate(
              container,
              owner,
              () => root.render(position(children)),
              () => {
                if (version !== revision) return
                reset()
                render()
              },
              () => {
                if (version === revision) flush()
              }
            )
          } else {
            if (owner.boundaries?.size) for (const resume of owner.boundaries) resume()
            const early = !!owner.pendingShell
            if (early) {
              owner.pendingShell = undefined
              reset()
            }
            root.render(hydratable ? unpack(children) : children)
            if (early)
              owner.onRecoverableError?.(
                Error(
                  'This root received an early update, before anything was able hydrate. Switched the entire root to client rendering.'
                ),
                { componentStack: '' }
              )
          }
        })
      const attempt = () => {
        try {
          owner.transitioning = transition
          try {
            render()
          } finally {
            owner.transitioning = false
          }
          const error = owner.transitionError
          if (error) {
            owner.transitionError = undefined
            queueRetry(() => {
              if (version !== revision) return
              reset()
              render()
              const message =
                'There was an error during concurrent rendering but React was able to recover by instead synchronously rendering the entire root.'
              owner.onRecoverableError?.(new Error(message, { cause: error.cause }), { componentStack: '' })
            })
          }
        } catch (error) {
          if (!owner.onUncaughtError) throw error
          owner.onUncaughtError(error, { componentStack: '' })
        }
      }
      cancel?.()
      const release = transition ? action!.hold() : undefined
      const start = () => {
        try {
          // A pending transition can block on resources. Commit earlier
          // urgent work first so its UI remains visible in the meantime.
          if (closed || version !== (transition ? revision : urgent)) return
          owner.interrupt?.()
          owner.revision = (owner.revision ?? 0) + 1
          owner.suspendedTransition = false
          assignAction(owner, action)
          owner.resumeTransition = transition
            ? () => {
                if (version !== revision) return
                owner.suspendedTransition = false
                owner.revision = (owner.revision ?? 0) + 1
                children = replayChildren(children)
                attempt()
              }
            : undefined
          cancel = transition ? waitForStyles(container, children, attempt) : undefined
          if (!cancel) attempt()
        } finally {
          release?.()
        }
      }
      if (!deferRender(start)) {
        if (transition) scheduleWork(start)
        else if (initial) start()
        else scheduleRoot(owner, start)
      }
    },
    unmount() {
      owner.interrupt?.()
      owner.pendingShell = undefined
      closed = true
      cancelRoot(owner)
      revision++
      cancel?.()
      stopEvents()
      root.unmount()
    },
  }
}
export function createRoot(container: Container, options: RootOptions = {}): Root {
  return makeRoot(container, options, false)
}
export function hydrateRoot(container: Container, children: Child, options: RootOptions = {}): Root {
  const root = makeRoot(container, options, true)
  root.render(children)
  return root
}
export default { createRoot, hydrateRoot }
