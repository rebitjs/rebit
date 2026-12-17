import { renderProvider, useContext } from './hooks.js'
import { jsx } from './jsx-runtime.js'
import { compare, shallowEqual } from './runtime.js'
import { development } from './development.js'

// Keep the public descriptors as data. The callable implementation belongs
// to this renderer and must not appear in component library enumeration.
const renderers = new WeakMap<object, Function>()
export function exotic<T extends Function>(descriptor: object, render: T, inner?: Function): T {
  renderers.set(descriptor, render)
  if (development && inner) {
    let name: string | undefined
    Object.defineProperty(descriptor, 'displayName', {
      configurable: true,
      get() { return name },
      set(value) {
        name = value
        Object.defineProperty(render, 'displayName', { value, configurable: true })
        if (!inner.name && !(inner as any).displayName) {
          Object.defineProperty(inner, 'name', { value, configurable: true })
          ;(inner as any).displayName = value
        }
      },
    })
  }
  return descriptor as T
}
export function renderer(type: any) {
  if (!type || typeof type !== 'object') return type
  const local = renderers.get(type)
  if (local) return local
  // SSR elements may come from another module instance. Reconstruct the
  // adapter with this renderer's hooks from the public element type.
  let render
  switch (type.$$typeof) {
    case Symbol.for('react.context'):
      render = function Provider(props: any) { return renderProvider(type, props) }
      break
    case Symbol.for('react.consumer'):
      render = function Consumer(props: any) { return props.children(useContext(type._context)) }
      break
    case Symbol.for('react.memo'):
      render = Object.assign((props: any) => jsx(type.type, props), {
        [compare]: type.compare ?? shallowEqual,
        displayName: type.displayName || type.type?.name,
      })
      break
    case Symbol.for('react.forward_ref'):
      render = function ForwardRef({ ref, ...props }: any) {
        const invoke = type.render
        return invoke(props, ref ?? null)
      }
      break
    case Symbol.for('react.lazy'):
      render = function Lazy(props: any) { return jsx(type._init(type._payload), props) }
      break
    default: return type
  }
  renderers.set(type, render)
  return render
}
