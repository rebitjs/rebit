import { development } from './development.js'
import { Fragment, jsx, jsxs, type Key, type Props, type VNode } from './jsx-runtime.js'
export { Fragment, type JSX } from './jsx-runtime.js'

const factory = development ? jsxDEV : undefined
export { factory as jsxDEV }
function jsxDEV(type: VNode['type'], props: Props, key?: Key | null,
  staticChildren = false, _source?: unknown, _self?: unknown) {
  return staticChildren ? jsxs(type, props, key) : jsx(type, props, key)
}

export default { Fragment, jsxDEV: factory }
