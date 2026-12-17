import { elementSymbol } from './jsx-runtime.js'

export const lazyType = Symbol('rebit.lazy')
export function iteratorFor(value: any) {
  return value?.[Symbol.iterator] ?? value?.['@@iterator']
}
export function asArray(value: any) {
  return Array.from({ [Symbol.iterator]: () => iteratorFor(value).call(value) })
}
export function invalidChild(value: any, stringify = false) {
  if (value.$$typeof === Symbol.for('react.element')) {
    return Error(
      'A React Element from an older version of React was rendered. ' +
        'This is not supported. It can happen if:\n' +
        '- Multiple copies of the "react" package is used.\n' +
        '- A library pre-bundled an old copy of "react" or "react/jsx-runtime".\n' +
        '- A compiler tries to "inline" JSX instead of using the runtime.'
    )
  }
  if (value.$$typeof === elementSymbol) {
    const type = value.type
    return Error(
      'Element type is invalid: expected a string (for built-in components) ' +
        'or a class/function (for composite components) but got: ' +
        (type === null ? 'null' : typeof type) +
        '.'
    )
  }
  let description = stringify ? String(value) : Object.prototype.toString.call(value)
  if (description === '[object Object]')
    description = 'object with keys {' + Object.keys(value).join(', ') + '}'
  return Error(
    'Objects are not valid as a React child (found: ' +
      description +
      '). ' +
      'If you meant to render a collection of children, use an array instead.'
  )
}
