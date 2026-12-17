import { builtinName } from './builtins.js'
import { development, elementOwner, propOwners, withStack } from './development.js'
import type { ReadonlySignal } from './signals.js'
import type { Ref } from './lifecycle.js'

export type Key = string | number | bigint
export type Child =
  | VNode
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | ReadonlySignal<unknown>
  | readonly Child[]
export type Component<P = any> = (props: P) => Child
export type ComponentClass<P = any> = new (props: P, context?: any) => { render(): Child }
export type Props = Record<string, any>
export interface VNode {
  type: string | Component | ComponentClass | typeof Fragment
  props: Props
  key: string | null
  $$typeof?: symbol
  ref?: Ref<any>
}

type Bindable<T> = T | ReadonlySignal<T>
export type SyntheticEvent<T = Element, E extends Event = Event> = E & {
  currentTarget: T
  nativeEvent: E
  preventDefault(): void
  isDefaultPrevented(): boolean
  stopPropagation(): void
  isPropagationStopped(): boolean
  persist(): void
}
type EventHandler<T, E extends Event> = (event: SyntheticEvent<T, E>) => void
type Attributes<T extends Element> = {
  key?: Key
  ref?: Ref<T>
  children?: Child
  className?: Bindable<string | undefined>
  style?: Bindable<Record<string, string | number | undefined>>
  onClick?: EventHandler<T, MouseEvent>
  onDoubleClick?: EventHandler<T, MouseEvent>
  onCompositionStart?: EventHandler<T, CompositionEvent>
  onCompositionUpdate?: EventHandler<T, CompositionEvent>
  onCompositionEnd?: EventHandler<T, CompositionEvent>
  onInput?: EventHandler<T, Event>
  onChange?: (event: Event & { currentTarget: T; target: T }) => void
  onSubmit?: EventHandler<T, SubmitEvent>
  onKeyDown?: EventHandler<T, KeyboardEvent>
  onKeyUp?: EventHandler<T, KeyboardEvent>
  onBlur?: EventHandler<T, FocusEvent>
  onFocus?: EventHandler<T, FocusEvent>
  [attr: string]: unknown
}
export namespace JSX {
  export type Element = VNode
  export type ElementType = keyof IntrinsicElements | Component | ComponentClass
  export type IntrinsicElements = { [K in keyof HTMLElementTagNameMap]: Attributes<HTMLElementTagNameMap[K]> } & {
    [K in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: Attributes<SVGElementTagNameMap[K]>
  } & { [name: `${string}-${string}`]: Attributes<HTMLElement> }
  export interface ElementChildrenAttribute {
    children: unknown
  }
  export interface IntrinsicAttributes {
    key?: Key
  }
  export interface IntrinsicClassAttributes<T> {
    ref?: Ref<T>
  }
}

export const Fragment = Symbol.for('react.fragment')
export const elementSymbol = Symbol.for('react.transitional.element')

let warnedKey = false
let warnedSpread: Set<string> | undefined
let warnedLists: Set<string> | undefined
let warnedRefs: Set<string> | undefined

// Validation belongs to reconciliation. Tools may construct elements solely
// to inspect or compare their props without ever rendering them.
function keyStack(child: any, source: any) {
  let stack = '\n    at ' + nameOf(child.type)
  // The JSX call may be nested inside a helper or an iterator callback.
  // Read the captured stack only when a warning actually needs these frames.
  if (source?.name) {
    const frames: string[] = []
    for (const line of child._debugStack?.stack?.split('\n') ?? []) {
      const name = line.match(/^\s+at (\S+) \(/)?.[1]
      if (!name || /^(?:Object\.)?(makeElement|jsxDEV|jsx|jsxs|createElement)$/.test(name)) continue
      if (name === source.name) {
        stack += frames.join('')
        break
      }
      frames.push('\n    at ' + name)
    }
  }
  for (; source; source = source.debugOwner)
    if (source.name) stack += '\n    at ' + source.name
  return stack
}
export function validateKeys(list: any[], parent: string, returned = false, iterable = false) {
  const component = elementOwner as { name?: string; debugOwner?: { name?: string } } | null
  const owner = returned ? component?.debugOwner : component
  const name = owner?.name || parent
  const keys = new Set<string>()
  for (const child of list) {
    if (child?.key != null && child.$$typeof === elementSymbol) {
      if (keys.has(child.key))
        withStack(keyStack(child, child._owner), () => console.error('Encountered two children with the same key, `' + child.key +
          '`. Keys should be unique so that components maintain their identity across updates. ' +
          'Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported ' +
          'and could change in a future version.'))
      keys.add(child.key)
    }
    const store = child?._store
    if (!store || store.validated === 1 || (child.key != null && store.validated !== 2)) continue
    store.validated = 1
    if (warnedLists?.has(name)) continue
    ;(warnedLists ??= new Set()).add(name)
    const location = owner?.name ? 'Check the render method of `' + name + '`.' : 'Check the top-level render call using <' + name + '>.'
    const from = iterable || (child._owner && child._owner !== owner)
      ? ' It was passed a child from ' + (iterable ? parent : child._owner?.name || nameOf(child.type)) + '.' : ''
    const stack = typeof child.type === 'string' ? keyStack(child, child._owner)
      : '\n    at ' + (child._owner?.name || nameOf(child.type))
    withStack(stack, () => console.error('Each child in a list should have a unique "key" prop.%s%s See https://react.dev/link/warning-keys for more information.',
      '\n\n' + location, from))
  }
}
function nameOf(type: VNode['type']) {
  if (typeof type === 'symbol') return builtinName(type) || 'Component'
  return typeof type === 'string' ? type : (type as any)?.displayName || (type as any)?.name || 'Component'
}

export function jsx(type: VNode['type'], props: Props, key?: Key | null): VNode {
  if (development) return makeElement(type, props, key, false, true)
  return makeElement(type, props, key)
}
export function staticChildren<T extends unknown[]>(children: T): T {
  if (development) for (const child of children as any[]) if (child?._store) child._store.validated = 1
  return children
}
export function makeElement(type: VNode['type'], props: Props, key?: Key | null, fixed = false, automatic = false, source = elementOwner, clone = false): VNode {
  if (development && type === Fragment) {
    const invalid = Object.keys(props).find(k => k !== 'key' && k !== 'ref' && k !== 'children')
    if (invalid) console.error('Invalid prop `' + invalid + '` supplied to `React.Fragment`. React.Fragment can only have `key`, `ref`, and `children` props.' +
      ((source as any)?.name ? '\n    at ' + (source as any).name : ''))
  }
  if (development && fixed && Array.isArray(props.children)) staticChildren(props.children)
  if (Object.hasOwn(props, 'key') &&
    !(development && (Object.getOwnPropertyDescriptor(props, 'key')?.get as any)?.isReactWarning)) {
    const { key: propKey, ...rest } = props
    if (development && automatic && propKey !== undefined) {
      const name = nameOf(type)
      const fields = Object.keys(rest).map(k => k + ': ...').join(', ')
      if (!warnedSpread?.has(name + fields)) {
        ;(warnedSpread ??= new Set()).add(name + fields)
        console.error('A props object containing a "key" prop is being spread into JSX:\n' +
          '  let props = {key: someKey' + (fields ? ', ' + fields : '') + '};\n  <' + name + ' {...props} />\n' +
          'React keys must be passed directly to JSX without using spread:\n' +
          '  let props = {' + fields + '};\n  <' + name + ' key={someKey} {...props} />' +
          (elementOwner ? '\n    at ' + (elementOwner as { name: string }).name : ''))
      }
    }
    if (propKey !== undefined) key = propKey
    props = rest
  }
  if (development && key && typeof key === 'object') {
    try { void ('' + key) } catch (error) {
      console.error('The provided key is an unsupported type ' + (key as any).constructor.name + '. This value must be coerced to a string before using it here.')
      throw error
    }
  }
  const normalized = key === undefined ? null : '' + key
  const ref = props.ref ?? null
  if (!development) return { $$typeof: elementSymbol, type, key: normalized, ref, props }
  propOwners.set(props, source)
  const store = Object.defineProperty({}, 'validated', { value: 0, writable: true })
  const element = { $$typeof: elementSymbol, type, key: normalized, props, _owner: source, _store: store }
  if (!clone && normalized !== null && Object.isExtensible(props)) {
    const warnKey = () => {
      if (!warnedKey) {
        warnedKey = true
        console.error(nameOf(type) + ': `key` is not a prop. Trying to access it will result in `undefined` being returned. ' +
          'If you need to access the same value within the child component, you should pass it as a different prop. ' +
          '(https://react.dev/link/special-props)')
      }
      return undefined
    }
    warnKey.isReactWarning = true
    Object.defineProperty(props, 'key', { get: warnKey })
  }
  Object.defineProperties(element, {
    ref: ref === null ? { value: null } : {
      get() {
        const name = nameOf(type)
        if (!warnedRefs?.has(name)) {
          ;(warnedRefs ??= new Set()).add(name)
          console.error('Accessing element.ref was removed in React 19. ref is now a regular prop. It will be removed from the JSX Element type in a future release.')
        }
        return ref
      },
    },
    _debugInfo: { value: null },
    _debugStack: { value: Error('react-stack-top-frame') },
    _debugTask: { value: null },
  })
  Object.freeze(props)
  return Object.freeze(element) as VNode
}
export function jsxs(type: VNode['type'], props: Props, key?: Key | null) {
  if (development && props.children !== undefined) {
    if (Array.isArray(props.children)) Object.freeze(props.children)
    else console.error('React.jsx: Static children should always be an array. ' +
      'You are likely explicitly calling React.jsxs or React.jsxDEV. Use the Babel transform instead.')
  }
  return makeElement(type, props, key, true, true)
}

export default { Fragment, jsx, jsxs }
