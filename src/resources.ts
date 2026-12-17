export const browserType = Symbol.for('react.recoverable')
export interface BrowserUsable {
  $$typeof: typeof browserType
  reason?: string | (() => unknown)
}
export class BrowserOnlyError extends Error {}

export function isThenable(value: any): value is PromiseLike<any> {
  return value != null && typeof value.then === 'function'
}
const promises = new WeakMap<object, { status: 'pending' | 'fulfilled' | 'rejected'; value?: any }>()
export function readPromise<T>(resource: PromiseLike<T>): T {
  if ((resource as any).status === 'fulfilled') return (resource as any).value
  if ((resource as any).status === 'rejected') throw (resource as any).reason
  let result = promises.get(resource)
  if (!result) {
    result = { status: 'pending' }
    promises.set(resource, result)
    resource.then(
      value => {
        result!.status = 'fulfilled'
        result!.value = value
      },
      error => {
        result!.status = 'rejected'
        result!.value = error
      }
    )
  }
  if (result.status === 'fulfilled') return result.value
  throw result.status === 'rejected' ? result.value : resource
}

export function browserError(value: BrowserUsable, outside = false) {
  let cause: unknown
  try {
    cause = typeof value.reason === 'function' ? value.reason() : value.reason
  } catch {
    cause = 'The reason for browser-only rendering could not be determined because its initializer threw.'
  }
  return new BrowserOnlyError(
    outside
      ? "The server render could not complete because client rendering was requested outside a Suspense boundary. See this error's cause for additional details."
      : 'Browser-only rendering was requested by `browser()`.',
    value.reason === undefined ? undefined : { cause }
  )
}
