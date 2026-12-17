import { development } from './development.js'
import { asArray, iteratorFor, invalidChild, lazyType } from './children.js'
import { use } from './hooks.js'
import { isThenable } from './lifecycle.js'
import { Fragment, elementSymbol, makeElement, type Child, type VNode, type Props } from './jsx-runtime.js'

let warnedTransform = false
export function createElement(type: VNode['type'], props?: Props | null, ...children: Child[]): VNode {
  if (development && !warnedTransform && props && Object.hasOwn(props, '__self') && !Object.hasOwn(props, 'key')) {
    warnedTransform = true
    console.warn('Your app (or one of its dependencies) is using an outdated JSX transform. Update to the modern JSX transform for faster performance: https://react.dev/link/new-jsx-transform')
  }
  const next = { ...props }
  delete next.__self
  delete next.__source
  if (development && children.length > 1) Object.freeze(children)
  if (children.length) next.children = children.length === 1 ? children[0] : children
  const defaults = (type as any)?.defaultProps
  if (defaults) for (const name in defaults) if (next[name] === undefined) next[name] = defaults[name]
  return makeElement(type, next, undefined, children.length > 1)
}
export function isValidElement(v: any): v is VNode {
  return v != null && (v.$$typeof === elementSymbol || typeof v.type?.unpack === 'function')
}
export function unpack(v: any): any {
  if (v?.type?.unpack) return v.type.unpack(v.props)
  return v
}
export function cloneElement(element: VNode, props?: Props | null, ...children: Child[]): VNode {
  if (element == null)
    throw Error('The argument must be a React element, but you passed ' + element + '.')
  const original = unpack(element)
  const next = { ...original.props }
  if (props) for (const key of Object.keys(props)) {
    if (key !== '__source' && key !== '__self' && !(key === 'ref' && props[key] === undefined))
      next[key] = props[key]
  }
  if (children.length) next.children = children.length === 1 ? children[0] : children
  return makeElement(original.type, next, original.key ?? undefined, children.length > 1, false,
    development && props?.ref === undefined ? original._owner : undefined, true)
}
function escapeKey(key: string) {
  return '$' + key.replace(/=/g, '=0').replace(/:/g, '=2')
}
function visit(children: any, fn: (child: any, path: string) => void, path = '') {
  if (children == null && !path) return
  if (children?.[lazyType]) return visit(children[lazyType](), fn, path)
  if (isThenable(children)) return visit(use(children), fn, path)
  if (typeof children === 'object' && iteratorFor(children)) {
    let i = 0
    for (const child of Array.isArray(children) ? children : asArray(children)) {
      const key = child?.key == null ? i.toString(36) : escapeKey(child.key)
      visit(child, fn, path ? path + ':' + key : '.' + key)
      i++
    }
  } else {
    if (
      children &&
      typeof children === 'object' &&
      !isValidElement(children) &&
      children.$$typeof !== Symbol.for('react.portal')
    )
      throw invalidChild(children, true)
    if (typeof children === 'function' || typeof children === 'symbol') return
    const child = typeof children === 'boolean' || children == null ? null : children
    fn(child, path || (child?.key == null ? '.0' : '.' + escapeKey(child.key)))
  }
}
function map<C, T>(children: C, fn: (child: any, index: number) => T, thisArg?: unknown): T[] {
  if (children == null) return children as any
  const result: T[] = []
  let index = 0
  visit(children, (child, path) => {
    const mapped = fn.call(thisArg, child, index++)
    function append(value: any, key: string) {
      if (value == null) return
      if (isValidElement(value)) {
        const prefix =
          !Array.isArray(mapped) && value.key != null && value.key !== child?.key
            ? value.key.replace(/\/+/g, '$&/') + '/'
            : ''
        if (development && (value as any)._store) {
          const clone = makeElement(value.type, value.props, prefix + key, false, false, (value as any)._owner, true)
          ;(clone as any)._store.validated = (value as any)._store.validated
          // A generated traversal key does not absolve the source list of
          // supplying a stable key. Preserve the deferred warning on clones.
          if (child?._store && !child._store.validated && child.key == null && child !== children)
            (clone as any)._store.validated = 2
          value = clone
        } else value = { ...value, key: prefix + key }
      }
      result.push(value)
    }
    if (Array.isArray(mapped)) visit(mapped, (value, key) => append(value, path.replace(/\/+/g, '$&/') + '/' + key))
    else append(mapped, path)
  })
  return result
}
export const Children = {
  map,
  forEach(children: unknown, fn: (child: any, index: number) => void, thisArg?: unknown) {
    let index = 0
    visit(children, child => fn.call(thisArg, child, index++))
  },
  count(children: unknown) {
    let count = 0
    visit(children, () => count++)
    return count
  },
  only(child: unknown) {
    if (!isValidElement(child)) throw Error('React.Children.only expected to receive a single React element child.')
    return child
  },
  toArray(children: unknown): Child[] {
    return map(children, child => child) ?? []
  },
}
export { Fragment }
