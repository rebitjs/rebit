import { asArray, iteratorFor, invalidChild, lazyType } from './children.js'
import { use } from './hooks.js'
import { isThenable } from './lifecycle.js'
import { Fragment, elementSymbol, jsx, type Child, type VNode, type Props } from './jsx-runtime.js'

export function createElement(type: VNode['type'], props?: Props | null, ...children: Child[]): VNode {
  const next = { ...props }
  if (children.length) next.children = children.length === 1 ? children[0] : children
  return jsx(type, next)
}
export function isValidElement(v: any): v is VNode {
  return v != null && (v.$$typeof === elementSymbol || typeof v.type?.unpack === 'function')
}
export function unpack(v: any): any {
  if (v?.type?.unpack) return v.type.unpack(v.props)
  return v
}
export function cloneElement(element: VNode, props?: Props | null, ...children: Child[]): VNode {
  if (!isValidElement(element))
    throw TypeError('The argument must be a React element, but you passed ' + element + '.')
  const original = unpack(element)
  const next = { ...original.props, ...props }
  if (props?.ref === undefined && original.props.ref !== undefined) next.ref = original.props.ref
  if (children.length) next.children = children.length === 1 ? children[0] : children
  return jsx(original.type, next, original.key ?? undefined)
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
        value = { ...value, key: prefix + key }
      }
      result.push(value)
    }
    if (Array.isArray(mapped)) visit(mapped, (value, key) => append(value, path + '/' + key))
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
    if (!isValidElement(child)) throw Error('Children.only expected a single element')
    return child
  },
  toArray(children: unknown): Child[] {
    return map(children, child => child) ?? []
  },
}
export { Fragment }
