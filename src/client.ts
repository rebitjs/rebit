import { development, classWarning } from './development.js'
import { inTransition } from './hooks.js'
import { assignAction, activeAction } from './actions.js'
import { waitForStyles } from './client-head.js'
import { listenEvents } from './events.js'
import { deferRender } from './transitions.js'
import { runtime } from './runtime.js'
import { hydrate, queueRetry } from './hydrate.js'
import { acting, commit, committing, current, effectOwner, withOwner, replayChildren, type Owner, type RootOptions } from './lifecycle.js'
import { scheduleWork, scheduleRoot, cancelRoot } from './scheduler.js'
import { unpack } from './elements.js'
import { position } from './tree-id.js'
import type { Child } from './jsx-runtime.js'

import { version } from './react.js'
export { version }
export type { RootOptions }
export interface Root {
  render(children: Child): void
  unmount(): void
}
export type Container = Element | DocumentFragment | Document
let containers: WeakSet<Node> | undefined
const effectAdvice = ' To execute a side effect after rendering, declare it in a component body with useEffect().'
function validateRender(children: unknown, extra: unknown) {
  if (typeof extra === 'function') console.error('does not support the second callback argument.' + effectAdvice)
  else if (extra && (extra as Node).nodeType)
    console.error("You passed a container to the second argument of root.render(...). You don't need to pass it again since you already passed it to create the root.")
  else if (extra !== undefined)
    console.error('You passed a second argument to root.render(...) but it only accepts one argument.')
  if (typeof children === 'function') {
    const name = children.name || 'Component'
    console.error('Functions are not valid as a React child. This may happen if you return ' + name + ' instead of <' +
      name + ' /> from render. Or maybe you meant to call this function rather than return it.\n  root.render(' + name + ')')
  } else if (typeof children === 'symbol')
    console.error('Symbols are not valid as a React child.\n  root.render(' + String(children) + ')')
}
function makeRoot(container: Container, options: RootOptions, hydratable: boolean) {
  if (!container || ![1, 9, 11].includes(container.nodeType))
    throw Error('Target container is not a DOM element.')
  const owner: Owner = { ...options, hydratable, container }
  if (development) {
    if (containers?.has(container))
      console.error('You are calling ReactDOMClient.createRoot() on a container that has already been passed to createRoot() before. Instead, call root.render() on the existing root instead if you want to update it.')
    ;(containers ??= new WeakSet()).add(container)
    if (!hydratable && (options as any)?.$$typeof === Symbol.for('react.transitional.element'))
      console.error('You passed a JSX element to createRoot. You probably meant to call root.render instead. Example usage:\n\n  let root = createRoot(domContainer);\n  root.render(<App />);')
    const report = owner.onRecoverableError
    owner.onRecoverableError = report ? (error, info) => {
      Object.defineProperty(info, 'digest', {
        get() {
          console.error('You are accessing "digest" from the errorInfo object passed to onRecoverableError. ' +
            'This property is no longer provided as part of errorInfo but can be accessed as a property of the Error instance itself.')
        },
      })
      report(error, info)
    } : error => console.error(error)
  }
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
      if (development) {
        validateRender(children, arguments[1])
        if (current?.classRender && current.stateNode)
          classWarning(current.stateNode.constructor, 'Render methods should be a pure function of props and state; triggering nested component updates from render is not allowed. If necessary, trigger nested updates in componentDidUpdate.\n\nCheck the render method of ' + current.name + '.')
      }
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
          // A top-level host node has no component scope for the usual
          // render error replay. Retry that render once from a clean root.
          if (development && owner.hostFailure && !hydratable && owner.hostFailure.cause === error) {
            owner.hostFailure = undefined
            try {
              reset()
              render()
              return
            } catch (retryError) {
              reset()
              error = retryError
            } finally { owner.hostFailure = undefined }
          }
          if (!owner.onUncaughtError) throw error
          owner.onUncaughtError(error, { componentStack: '' })
        }
      }
      cancel?.()
      // Join overlapping actions when queued. The original async action
      // may resolve before the scheduler runs its transition render.
      if (transition) assignAction(owner, action)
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
        else scheduleRoot(owner, start, development && acting > 0)
      }
    },
    unmount() {
      if (development) {
        containers?.delete(container)
        if (typeof arguments[0] === 'function') console.error('does not support a callback argument.' + effectAdvice)
        const source = current ?? effectOwner
        if (committing || source)
          console.error('Attempted to synchronously unmount a root while React was already rendering. React cannot finish unmounting the root until the current render has completed, which may lead to a race condition.' +
            (source?.name ? '\n    at ' + source.name : ''))
      }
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
  if (development && arguments.length < 2)
    console.error('Must provide initial children as second argument to hydrateRoot. Example usage: hydrateRoot(domContainer, <App />)')
  root.render(children)
  return root
}
export default { createRoot, hydrateRoot, version }
