import { renderer } from './exotic.js'
import { asArray, iteratorFor, lazyType } from './children.js'
import { Fragment, type VNode } from './jsx-runtime.js'

// Each list adds enough high bits to distinguish all of its one-based
// slots, including null children. Strings keep deep paths lossless.
export function branch(path: string, count: number, index: number) {
  return (index + 1).toString(2).padStart(count.toString(2).length, '0') + path
}
export function descendant(path: string, hasIds: boolean) {
  return hasIds ? '1' + path : path
}
export const treePath = Symbol('rebit.treePath')
export type Positioned = VNode & { [treePath]?: string }

// Annotate only the initial hydration tree, stopping at component boundaries.
// The same element can occur in two slots, so never mutate the original.
export function position(value: any, path = ''): any {
  if (value?.[lazyType]) return { type: value[lazyType], props: {}, key: null, [treePath]: path }
  if (!value || typeof value !== 'object') return value
  if (iteratorFor(value)) {
    const list = Array.isArray(value) ? value : asArray(value)
    return list.map((item, index) => position(item, branch(path, list.length, index)))
  }
  if (value.type?.unpack) return position(value.type.unpack(value.props), path)
  if (typeof renderer(value.type) === 'function' || (typeof value.type === 'symbol' && (value.type !== Fragment || value.props.ref != null)))
    return { ...value, [treePath]: path }
  if ((typeof value.type === 'string' || value.type === Fragment) && value.props?.children != null)
    return { ...value, props: { ...value.props, children: position(value.props.children, path) } }
  return value
}
