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
type EventHandler<T, E extends Event> = (event: E & { currentTarget: T; nativeEvent: E; persist(): void }) => void
type Attributes<T extends Element> = {
  key?: Key
  ref?: Ref<T>
  children?: Child
  className?: Bindable<string | undefined>
  style?: Bindable<Record<string, string | number | undefined>>
  onClick?: EventHandler<T, MouseEvent>
  onDoubleClick?: EventHandler<T, MouseEvent>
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

export function jsx(type: VNode['type'], props: Props, key?: Key | null): VNode {
  if (Object.hasOwn(props, 'key')) {
    const { key: propKey, ...rest } = props
    if (propKey !== undefined) key = propKey
    props = rest
  }
  const defaults = (type as any)?.defaultProps
  if (defaults) {
    props = { ...props }
    for (const name in defaults) if (props[name] === undefined) props[name] = defaults[name]
  }
  return {
    $$typeof: elementSymbol,
    type,
    props,
    ref: props.ref ?? null,
    key: key === undefined ? null : '' + key,
  }
}
export { jsx as jsxs }
