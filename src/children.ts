import { development } from './development.js'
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
    let description: string = type === null ? 'null' : typeof type
    let advice = ''
    if (development) {
      if (type === undefined || (type && typeof type === 'object' && !Object.keys(type).length))
        advice = " You likely forgot to export your component from the file it's defined in, or you might have mixed up default and named imports."
      else if (type?.$$typeof === elementSymbol) {
        const inner = type.type
        const name = typeof inner === 'string' ? inner : inner?.$$typeof === Symbol.for('react.consumer')
          ? (inner._context?.displayName || 'Context') + '.Consumer' : inner?.displayName || inner?.name || 'Unknown'
        description = '<' + name + ' />'
        advice = ' Did you accidentally export a JSX literal instead of a component?'
      }
      if (value._owner?.name) advice += '\n\nCheck the render method of `' + value._owner.name + '`.'
    }
    return Error(
      'Element type is invalid: expected a string (for built-in components) ' +
        'or a class/function (for composite components) but got: ' +
        description + '.' + advice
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
