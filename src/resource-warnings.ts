import { current } from './lifecycle.js'
import type { HintOptions } from './head.js'

function describe(value: unknown) {
  if (value == null) return '`' + value + '`'
  if (typeof value === 'string') return value ? JSON.stringify(value) : 'an empty string'
  return 'something with type "' + typeof value + '"'
}

const methods: Record<string, string> = {
  'dns-prefetch': 'prefetchDNS', module: 'preinitModule', modulepreload: 'preloadModule',
}
export function checkHint(rel: string, href: string, options?: HintOptions) {
  function warn(detail: string) {
    console.error('ReactDOM.' + (methods[rel] ?? rel) + '(): Expected ' + detail +
      (current?.name ? '\n    at ' + current.name : ''))
  }
  const invalidHref = typeof href !== 'string' || !href
  const invalidOptions = !options || typeof options !== 'object'
  if (rel === 'dns-prefetch' || rel === 'preconnect') {
    if (invalidHref) warn('the `href` argument (first) to be a non-empty string but encountered ' + describe(href) + ' instead.')
    else if (rel === 'dns-prefetch' && options !== undefined)
      warn('only one argument, `href`, but encountered ' + describe(options) +
        ' as a second argument instead. This argument is reserved for future options and is currently disallowed. ' +
        (options?.crossOrigin != null ? 'It looks like the you are attempting to set a crossOrigin property for this DNS lookup hint. Browsers do not perform DNS queries using CORS and setting this attribute on the resource hint has no effect. ' : '') +
        'Try calling ReactDOM.prefetchDNS() with just a single string argument, `href`.')
    else if (options?.crossOrigin != null && typeof options.crossOrigin !== 'string')
      warn('the `crossOrigin` option (second argument) to be a string but encountered ' + describe(options.crossOrigin) +
        ' instead. Try removing this option or passing a string value instead.')
    return
  }
  if (rel === 'preinit') {
    if (invalidHref) warn('the `href` argument (first) to be a non-empty string but encountered ' + describe(href) + ' instead.')
    else if (invalidOptions) warn('the `options` argument (second) to be an object with an `as` property describing the type of resource to be preinitialized but encountered ' + describe(options) + ' instead.')
    else if (options.as !== 'style' && options.as !== 'script')
      warn('the `as` property in the `options` argument (second) to contain a valid value describing the type of resource to be preinitialized but encountered ' + describe(options.as) + ' instead. Valid values for `as` are "style" and "script".')
    return
  }
  const optional = rel !== 'preload'
  let details = invalidHref ? ' The `href` argument encountered was ' + describe(href) + '.' : ''
  if (invalidOptions) {
    if (!optional || options != null) details += ' The `options` argument encountered was ' + describe(options) + '.'
  } else if ((!optional || options.as != null) &&
    (rel === 'module' ? options.as !== 'script' : typeof options.as !== 'string' || !options.as)) {
    details += ' The `as` option encountered was ' + describe(options.as) + '.'
  }
  if (details) warn((rel === 'module' ? 'up to two arguments, a non-empty `href` string and, optionally, an `options` object with a valid `as` property.'
    : 'two arguments, a non-empty `href` string and' + (optional ? ', optionally,' : '') +
      ' an `options` object with an `as` property valid for a `<link rel="' + rel + '" as="..." />` tag.') + details)
}

export function checkStylesheet(tag: string, props: Record<string, any>, parent?: string) {
  if (typeof props.precedence !== 'string') return
  const { href, onLoad, onError, disabled } = props
  if (tag === 'style') {
    if (typeof href === 'string' && href.includes(' '))
      console.error('React expected the `href` prop for a <style> tag opting into hoisting semantics using the `precedence` prop to not have any spaces but ecountered spaces instead. using spaces in this prop will cause hydration of this style to fail on the client. The href for the <style> where this ocurred is "' + href + '".\n    at style')
    return
  }
  if (tag !== 'link' || props.rel !== 'stylesheet') return
  const prefix = parent ? 'React encountered a <link rel="stylesheet" href="' + href + '" ... /> with a `precedence` prop that also included the '
    : 'React encountered a `<link rel="stylesheet" .../>` with a `precedence` prop and '
  const advice = ' If your intent was to have React hoist and deduplciate this stylesheet using the `precedence` prop '
  const end = ', otherwise remove the `precedence` prop.\n    at ' + (parent || 'link')
  if (typeof href !== 'string' || !href)
    console.error(prefix + 'expected the `href` prop to be a non-empty string but ecountered ' + describe(href) +
      ' instead.' + advice + 'ensure there is a non-empty string `href` prop as well' + end)
  else if (onLoad || onError || disabled != null) {
    const handlers = onLoad || onError
    const keys = !handlers ? '`disabled` prop' : onLoad && onError ? '`onLoad` and `onError` props' : onLoad ? '`onLoad` prop' : '`onError` prop'
    console.error(prefix + (handlers ? '' : 'a ') + keys + '. The presence of ' +
      (handlers ? 'loading and error handlers' : 'the `disabled` prop') + ' indicates an intent to manage the stylesheet ' +
      (handlers ? 'loading' : 'active') + ' state from your from your Component code and React will not hoist or deduplicate this stylesheet.' +
      advice + 'remove the ' + keys + end)
  }
}
