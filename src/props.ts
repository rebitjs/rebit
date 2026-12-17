import { development, propOwners, withStack } from './development.js'
import { setEvent, releaseEvents, listenPopover } from './events.js'
import { fieldProps, finishField, isField, releaseField } from './fields.js'
import { formAction, listenForm, releaseForm } from './forms.js'
import { keepContent, deferAttribute, isHydrating } from './hydrate.js'
import { current, getOwner, setRef, type Scope } from './lifecycle.js'
import type { Props } from './jsx-runtime.js'

export const voidTags = new Set(
  'area base br col embed hr img input keygen link meta param source track wbr'.split(' ')
)
let warnedProps: Set<string> | undefined
const propNames: Record<string, string> = {
  class: 'className', classname: 'className', for: 'htmlFor', htmlfor: 'htmlFor',
  tabindex: 'tabIndex', readonly: 'readOnly', maxlength: 'maxLength', autofocus: 'autoFocus',
  children: 'children', size: 'size', credentialless: 'credentialless',
  acceptcharset: 'acceptCharset', textlength: 'textLength', xlinkhref: 'xlinkHref',
  'stroke-dasharray': 'strokeDasharray', strokedasharray: 'strokeDasharray',
  'arabic-form': 'arabicForm', 'x-height': 'xHeight',
}
const validAria = /^(atomic|autocomplete|braillelabel|brailleroledescription|busy|checked|colcount|colindex|colindextext|colspan|controls|current|describedby|description|details|disabled|dropeffect|errormessage|expanded|flowto|grabbed|haspopup|hidden|invalid|keyshortcuts|label|labelledby|level|live|modal|multiline|multiselectable|orientation|owns|placeholder|posinset|pressed|readonly|relevant|required|roledescription|rowcount|rowindex|rowindextext|rowspan|selected|setsize|sort|valuemax|valuemin|valuenow|valuetext|activedescendant)$/
let validatedFields: WeakSet<Element> | undefined
function validateProps(tag: string, props: Props, node?: Element) {
  function warn(message: string) {
    let stack = '\n    at ' + tag
    const source = propOwners.has(props) ? propOwners.get(props) as Scope | null : current
    for (let s = source; s; s = s.debugOwner === undefined ? s.parent : s.debugOwner) {
      if (s.name && s.name !== 'StrictMode') stack += '\n    at ' + s.name
      if (!node && getOwner()?.server && !s.root.server) break
    }
    withStack(null, () => console.error(message + stack))
  }
  if (node && tag.includes('-')) {
    for (const key of Object.keys(props)) {
      if (/^(offsetParent|offsetTop|offsetLeft|offsetWidth|offsetHeight|isContentEditable|outerText|outerHTML)$/.test(key))
        warn('Assignment to read-only property will result in a no-op: `' + key + '`')
    }
  }
  if (node && tag === 'form' && !isHydrating(node) && typeof props.action === 'function' && (props.encType != null || props.method != null))
    warn('Cannot specify a encType or method for a form that specifies a function as the action. React provides those automatically. They will get overridden.')
  if (node && !isHydrating(node) && typeof props.formAction === 'function') {
    if (props.formTarget != null)
      warn('Cannot specify a formTarget for a button that specifies a function as a formAction. The function will always be executed in the same window.')
    if (props.name != null && !warnedProps?.has('formAction.name')) {
      ;(warnedProps ??= new Set()).add('formAction.name')
      warn('Cannot specify a "name" prop for a button that specifies a function as a formAction. React needs it to encode which action should be invoked. It will get overridden.')
    }
  }
  if (tag === 'option' && props.value == null && !warnedProps?.has('option.value')) {
    if (props.dangerouslySetInnerHTML != null) {
      ;(warnedProps ??= new Set()).add('option.value')
      warn('Pass a `value` prop if you set dangerouslyInnerHTML so React knows which value should be selected.')
    } else if ([props.children].flat().some(child => child?.$$typeof)) {
      ;(warnedProps ??= new Set()).add('option.value')
      warn('Cannot infer the option value of complex children. Pass a `value` prop or use a plain string as children to <option>.')
    }
  }
  if (tag === 'option' && props.selected != null && !warnedProps?.has('option.selected')) {
    ;(warnedProps ??= new Set()).add('option.selected')
    warn('Use the `defaultValue` or `value` props on <select> instead of setting `selected` on <option>.')
  }
  if (props.contentEditable && props.children != null && !props.suppressContentEditableWarning)
    warn('A component is `contentEditable` and contains `children` managed by React. It is now your responsibility to guarantee that none of those nodes are unexpectedly modified or duplicated. This is probably not intentional.')
  if (props.style && typeof props.style === 'object' && !('value' in props.style)) {
    if (node) Object.freeze(props.style)
    for (const key in props.style) {
      if (key.startsWith('--')) continue
      const value = props.style[key]
      const once = (id: string, message: string) => {
        if (warnedProps?.has('style.' + id)) return
        ;(warnedProps ??= new Set()).add('style.' + id)
        warn(message)
      }
      if (key.includes('-')) {
        const camel = key.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_, c) => c.toUpperCase())
        once(key, 'Unsupported style property ' + key + '. Did you mean ' + camel + '?')
      } else if (/^(o|webkit|moz)[A-Z]/.test(key))
        once(key, 'Unsupported vendor-prefixed style property ' + key + '. Did you mean ' + key[0].toUpperCase() + key.slice(1) + '?')
      else if (typeof value === 'string' && /;\s*$/.test(value))
        once('value.' + value, 'Style property values shouldn\'t contain a semicolon. Try "' + key + ': ' + value.replace(/;\s*$/, '') + '" instead.')
      else if (typeof value === 'number' && !Number.isFinite(value))
        once(String(value), '`' + value + '` is an invalid value for the `' + key + '` css style property.')
    }
  }
  const aria = []
  const invalid = []
  for (const key in props) {
    if (warnedProps?.has(key) && key !== 'src' && key !== 'href') continue
    const lower = key.toLowerCase()
    const name = Object.hasOwn(propNames, lower) ? propNames[lower] : undefined
    const value = props[key]
    if (!validName(key)) warn('Invalid attribute name: `' + key + '`')
    else if ((tag.includes('-') && tag !== 'font-face') || typeof props.is === 'string') continue
    else if (lower === 'innerhtml')
      warn('Directly setting property `innerHTML` is not permitted. For more information, lookup documentation on `dangerouslySetInnerHTML`.')
    else if (key === 'aria')
      warn('The `aria` attribute is reserved for future use in React. Pass individual `aria-` attributes instead.')
    else if (lower.startsWith('aria-') && !validAria.test(lower.slice(5))) aria.push('`' + key + '`')
    else if (lower.startsWith('aria-') && lower !== key)
      warn('Unknown ARIA attribute `' + key + '`. Did you mean `' + lower + '`?')
    else if (/^aria[A-Z]/.test(key) && validAria.test(lower.slice(4)))
      warn('Invalid ARIA attribute `' + key + '`. Did you mean `aria-' + lower.slice(4) + '`?')
    else if (/^aria[A-Z]/.test(key))
      warn('Invalid ARIA attribute `' + key + '`. ARIA attributes follow the pattern aria-* and must be lowercase.')
    else if (name && name !== key)
      warn('Invalid DOM property `' + key + '`. Did you mean `' + name + '`?')
    else if (lower === 'onfocusin' || lower === 'onfocusout')
      warn('React uses onFocus and onBlur instead of onFocusIn and onFocusOut. All React events are normalized to bubble, so onFocusIn and onFocusOut are not needed/supported by React.')
    else if (node && lower === 'onkeydown' && key !== 'onKeyDown')
      warn('Invalid event handler property `' + key + '`. Did you mean `onKeyDown`?')
    else if (node && key !== 'onDblClick' && /^on./.test(key) && !(lower.replace(/capture$/, '') in node) &&
      !/^on(DragExit|Encrypted|FullscreenChange|FullscreenError|BeforeInput|Change|DoubleClick|MouseEnter|MouseLeave|PointerEnter|PointerLeave|Focus|Blur|Select|CompositionStart|CompositionUpdate|CompositionEnd|ScrollEnd|GotPointerCapture|LostPointerCapture|Pointer\w+|Transition\w+|Animation\w+|Toggle|BeforeToggle)(Capture)?$/.test(key))
      warn('Unknown event handler property `' + key + '`. It will be ignored.')
    else if (key === 'onDblClick' || /^on[a-z]/.test(key)) {
      const expected = key === 'onDblClick' ? 'onDoubleClick' : 'on' + key[2].toUpperCase() + key.slice(3)
      warn('Invalid event handler property `' + key + '`. ' + (node && (lower in node || key === 'onDblClick')
        ? 'Did you mean `' + expected + '`?' : 'React events use the camelCase naming convention, for example `onClick`.'))
    }
    else if (node && /^on[A-Z]/.test(key) && value != null && typeof value !== 'function')
      warn('Expected `' + key + '` listener to be a function, instead got ' + (value === false
        ? '`false`.\n\nIf you used to conditionally omit it with ' + key + '={condition && value}, pass ' + key + '={condition ? value : undefined} instead.'
        : 'a value of `' + typeof value + '` type.'))
    else if (key === 'popoverTarget' && value?.nodeType === 1)
      warn('The `popoverTarget` prop expects the ID of an Element as a string. Received ' + value.constructor.name + ' {} instead.')
    else if (key === 'is' && value != null && typeof value !== 'string')
      warn('Received a `' + typeof value + '` for a string attribute `is`. If this is expected, cast the value to a string.')
    else if (key === 'inert' && value === '')
      warn('Received an empty string for a boolean attribute `inert`. This will treat the attribute as if it were false. Either pass `false` to silence this warning, or pass `true` if you used an empty string in earlier versions of React to indicate this attribute is true.')
    else if (value === '' && !(node && tag === 'link' && props.precedence != null) && (key === 'src' || (key === 'href' && tag !== 'a') || (key === 'data' && tag === 'object')))
      warn('An empty string ("") was passed to the ' + key + ' attribute. ' +
        (key === 'src' ? 'This may cause the browser to download the whole page again over the network. ' : '') +
        'To fix this, either do not render the element at all or pass null to ' + key + ' instead of an empty string.')
    else if ((key === 'action' || key === 'formAction') && typeof value === 'symbol') invalid.push('`' + key + '`')
    else if (/^on[A-Z]/.test(key) || /^(ref|children|action|formAction|style|dangerouslySetInnerHTML|defaultChecked|defaultValue|suppressHydrationWarning|suppressContentEditableWarning)$/.test(key))
      continue
    else if (lower !== key && !name && !booleans.has(key) && !Object.hasOwn(names, key) && !svgNames.test(key) &&
      (lower.startsWith('data-') || Object.hasOwn(Object.prototype, key) || (!node && tag === 'link' && !/^(crossOrigin|referrerPolicy|fetchPriority|itemProp|imageSizes|imageSrcSet|hrefLang|charSet|itemType)$/.test(key)) || (node && node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
        !(key in node) && !/^(itemProp|itemType|itemID|itemRef|fetchPriority|formMethod|formTarget|formEncType|referrerPolicy|srcSet|inputMode|autoComplete|enterKeyHint|rowSpan|colSpan|contentEditable|spellCheck|popoverTarget|popoverTargetAction|acceptCharset)$/.test(key))))
      warn('React does not recognize the `' + key + '` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `' + lower + '` instead. If you accidentally passed it from a parent component, remove it from the DOM element.')
    else if (Number.isNaN(value))
      warn('Received NaN for the `' + key + '` attribute. If this is expected, cast the value to a string.')
    else if (typeof value === 'function' || typeof value === 'symbol') invalid.push('`' + key + '`')
    else if (booleans.has(key) && (value === 'true' || value === 'false'))
      warn('Received the string `' + value + '` for the boolean attribute `' + key + '`. ' +
        (value === 'false' ? 'The browser will interpret it as a truthy value.' :
          'Although this works, it will not work as expected if you pass the string "false".') +
        ' Did you mean ' + key + '={' + value + '}?')
    else if (typeof value === 'boolean' && key !== 'value' && !booleans.has(key) && !literal(key) && !/^(capture|download)$/.test(key))
      warn('Received `' + value + '` for a non-boolean attribute `' + key + '`.\n\n' +
        'If you want to write it to the DOM, pass a string instead: ' + key + '="' + value + '" or ' + key + '={value.toString()}.' +
        (value ? '' : '\n\nIf you used to conditionally omit it with ' + key + '={condition && value}, pass ' + key + '={condition ? value : undefined} instead.'))
    else continue
    ;(warnedProps ??= new Set()).add(key)
  }
  if (aria.length)
    warn('Invalid aria prop' + (aria.length > 1 ? 's ' : ' ') + aria.join(', ') + ' on <' + tag + '> tag. For details, see https://react.dev/link/invalid-aria-props')
  if (invalid.length) {
    const many = invalid.length > 1
    warn('Invalid ' + (many ? 'values for props ' : 'value for prop ') + invalid.join(', ') + ' on <' + tag +
      '> tag. Either remove ' + (many ? 'them' : 'it') + ' from the element, or pass a string or number value to keep ' +
      (many ? 'them' : 'it') + ' in the DOM. For details, see https://react.dev/link/attribute-behavior ')
  }
  if (!isField(tag)) return
  if (props.value === null && !warnedProps?.has('nullValue')) {
    ;(warnedProps ??= new Set()).add('nullValue')
    const empty = tag === 'select' && props.multiple ? 'an empty array when `multiple` is set to `true`' : 'an empty string'
    warn('`value` prop on `' + tag + '` should not be null. Consider using ' + empty +
      ' to clear the component or `undefined` for uncontrolled components.')
  }
  if (node) {
    if (validatedFields?.has(node)) return
    ;(validatedFields ??= new WeakSet()).add(node)
  }
  if (tag === 'input') {
    for (const key of ['checked', 'value']) {
      const initial = key === 'checked' ? 'defaultChecked' : 'defaultValue'
      if (props[key] !== undefined && props[initial] !== undefined && !warnedProps?.has('input.' + key)) {
        ;(warnedProps ??= new Set()).add('input.' + key)
        warn((current?.name || 'A component') + ' contains an input of type ' + props.type + ' with both ' + key +
          ' and ' + initial + ' props. Input elements must be either controlled or uncontrolled (specify either the ' +
          key + ' prop, or the ' + initial + ' prop, but not both). Decide between using a controlled or uncontrolled ' +
          'input element and remove one of these props. More info: https://react.dev/link/controlled-components')
      }
    }
  }
  if (tag === 'select' && props.value !== undefined && props.defaultValue !== undefined)
    warn('Select elements must be either controlled or uncontrolled (specify either the value prop, or the defaultValue prop, but not both). Decide between using a controlled or uncontrolled select element and remove one of these props. More info: https://react.dev/link/controlled-components')
  if (tag === 'textarea' && props.value !== undefined && props.defaultValue !== undefined && !warnedProps?.has('textarea.value')) {
    ;(warnedProps ??= new Set()).add('textarea.value')
    warn((current?.name || 'A component') + ' contains a textarea with both value and defaultValue props. Textarea elements must be either controlled or uncontrolled (specify either the value prop, or the defaultValue prop, but not both). Decide between using a controlled or uncontrolled textarea and remove one of these props. More info: https://react.dev/link/controlled-components')
  }
  if (tag === 'textarea' && props.children != null)
    warn('Use the `defaultValue` or `value` props instead of setting children on <textarea>.')
  if (props.onChange || props.disabled || props.readOnly) return
  const readOnly = /^(button|checkbox|hidden|image|radio|reset|submit)$/.test(props.type)
  const field = props.checked != null ? 'checked' : props.value != null && !readOnly && !props.onInput ? 'value' : null
  if (field) {
    const initial = field === 'value' ? 'defaultValue' : 'defaultChecked'
    warn('You provided a `' + field + '` prop to a form field without an `onChange` handler. ' +
      'This will render a read-only field. If the field should be mutable use `' + initial +
      '`. Otherwise, set ' + (tag === 'select' ? '`onChange`.' : 'either `onChange` or `readOnly`.'))
  }
}
export function validateContent(tag: string, props: Props, node?: Element) {
  if (development) validateProps(tag, props, node)
  const content = props.dangerouslySetInnerHTML
  if ((props.children != null || content != null) && (voidTags.has(tag) || tag === 'menuitem'))
    throw Error(
      tag + ' is a void element tag and must neither have `children` nor use `dangerouslySetInnerHTML`.'
    )
  if (content != null) {
    if (typeof content !== 'object' || !('__html' in content))
      throw Error(
        '`props.dangerouslySetInnerHTML` must be in the form `{__html: ...}`. Please visit https://react.dev/link/dangerously-set-inner-html for more information.'
      )
    if (props.children != null)
      throw Error('Can only set one of `children` or `props.dangerouslySetInnerHTML`.')
  }
}
// Expand shorthand keys only when checking a development update. A later
// assignment to the same longhand owns that part of the computed style.
function longhands(name: string) {
  const edges = ['Top', 'Right', 'Bottom', 'Left']
  if (/^(margin|padding)$/.test(name)) return edges.map(side => name + side)
  if (name === 'font') return ['Style', 'Variant', 'Weight', 'Size', 'Family', 'Stretch'].map(k => name + k).concat('lineHeight')
  if (name === 'background') return ['Position', 'Repeat', 'Size', 'Color', 'Image', 'Origin', 'Clip', 'Attachment'].map(k => name + k)
  if (/^border(Top|Right|Bottom|Left|Color|Width|Style)?$/.test(name)) {
    const suffix = name.slice(6)
    const sides = edges.includes(suffix) ? [suffix] : edges
    const types = /^(Color|Width|Style)$/.test(suffix) ? [suffix] : ['Color', 'Width', 'Style']
    return sides.flatMap(side => types.map(type => 'border' + side + type))
  }
  return [name]
}
function validateStyleUpdate(node: Element, prev: Props, next: Props) {
  const owners = new Map<string, string>()
  const changed = new Map<string, string>()
  for (const key of Object.keys(prev))
    if (!Object.hasOwn(next, key)) for (const name of longhands(key)) changed.set(name, key)
  for (const key of Object.keys(next)) {
    for (const name of longhands(key)) {
      owners.set(name, key)
      if (prev[key] !== next[key]) changed.set(name, key)
    }
  }
  const seen = new Set<string>()
  for (const [name, key] of changed) {
    const other = owners.get(name)
    if (!other || key === other || seen.has(key + ':' + other)) continue
    seen.add(key + ':' + other)
    console.error((next[key] == null || next[key] === '' ? 'Removing' : 'Updating') +
      ' a style property during rerender (' + key + ') when a conflicting property is set (' + other +
      ") can lead to styling bugs. To avoid this, don't mix shorthand and non-shorthand properties for the same value; instead, replace the shorthand with separate values.\n    at " + node.localName)
  }
}
export function validateStyle(value: unknown) {
  if (value != null && typeof value !== 'object')
    throw Error(
      "The `style` prop expects a mapping from style properties to values, not a string. For example, style={{marginRight: spacing + 'em'}} when using JSX."
    )
}
export function validName(name: string) {
  return /^[\p{L}_:][\p{L}\p{N}\p{M}_.:\-·]*$/u.test(name)
}
const unitless = new Set(
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth WebkitLineClamp'.split(
    ' '
  )
)
export function style(props: Props) {
  const values: string[] = []
  for (const [key, v] of Object.entries(props)) {
    const value = styleValue(key, v)
    if (!value) continue
    const name = key.startsWith('--')
      ? key
      : key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace(/^ms-/, '-ms-')
    values.push(name + ':' + value)
  }
  return values.join(';')
}
export function styleValue(name: string, value: any) {
  if (value == null || typeof value === 'boolean') return ''
  return typeof value === 'number' && value !== 0 && !name.startsWith('--') && !unitless.has(name)
    ? value + 'px'
    : ('' + value).trim()
}
const svgNames =
  /^(?:accentHeight|arabicForm|alignmentBaseline|baselineShift|clipPath|clipRule|colorInterpolation|colorInterpolationFilters|dominantBaseline|fillOpacity|fillRule|floodColor|floodOpacity|fontFamily|fontSize|fontWeight|markerEnd|markerMid|markerStart|pointerEvents|shapeRendering|stopColor|stopOpacity|strokeDasharray|strokeDashoffset|strokeLinecap|strokeLinejoin|strokeMiterlimit|strokeOpacity|strokeWidth|textAnchor|textDecoration|vectorEffect)$/
const names: Record<string, string> = {
  className: 'class',
  htmlFor: 'for',
  acceptCharset: 'accept-charset',
  httpEquiv: 'http-equiv',
  tabIndex: 'tabindex',
  crossOrigin: 'crossorigin',
  charSet: 'charset',
  xlinkHref: 'xlink:href',
}
export function attributeName(name: string) {
  return Object.hasOwn(names, name)
    ? names[name]
    : svgNames.test(name)
      ? name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
      : name
}
const booleans = new Set(
  'allowFullScreen async credentialless autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden inert itemScope loop multiple muted noModule noValidate open playsInline readOnly required reversed scoped seamless selected checked'.split(
    ' '
  )
)
export function attributeValue(name: string, value: any, tag?: string) {
  // Calling form.submit() skips the submit event and would otherwise
  // navigate away before the function action can handle the submission.
  if ((name === 'action' || name === 'formAction') && typeof value === 'function')
    return "javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, use form.requestSubmit() instead.')"
  if (value == null || typeof value === 'function' || typeof value === 'symbol') return null
  if (/^(size|span|cols|rows)$/.test(name) && !(Number(value) >= 1)) return null
  if ((name === 'rowSpan' || name === 'start') && Number.isNaN(Number(value))) return null
  if (
    value === '' &&
    (name === 'src' || (name === 'href' && tag !== 'a') || (name === 'data' && tag === 'object'))
  )
    return null
  if (booleans.has(name)) return value ? '' : null
  if (typeof value === 'boolean' && !literal(name))
    return value && (name === 'capture' || name === 'download') ? '' : null
  let result: string
  try {
    if (development && typeof value === 'object') void ('' + value)
    result = '' + value
  } catch (error) {
    if (development)
      console.error('The provided `' + name + '` attribute is an unsupported type ' + value.constructor?.name +
        '. This value must be coerced to a string before using it here.\n    at ' + tag)
    throw error
  }
  if (
    (/^(href|src|xlink:?href|action|formAction)$/i.test(name) || (name === 'data' && tag === 'object')) &&
    /^javascript:/i.test(result.replace(/[\x00-\x20]/g, ''))
  )
    return "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')"
  return result
}
function literal(name: string) {
  return (
    name.startsWith('aria-') ||
    name.startsWith('data-') ||
    [
      'contentEditable',
      'draggable',
      'spellCheck',
      'focusable',
      'autoReverse',
      'externalResourcesRequired',
    ].includes(name)
  )
}
function setStyle(el: HTMLElement, name: string, value: any) {
  const style = el.style
  if (development && value && typeof value === 'object') {
    try { value = '' + value } catch (error) {
      console.error('The provided `' + name + '` CSS property is an unsupported type ' + value.constructor?.name +
        '. This value must be coerced to a string before using it here.\n    at ' + el.localName)
      throw error
    }
  }
  if (name.startsWith('--')) style.setProperty(name, styleValue(name, value))
  else (style as any)[name] = styleValue(name, value)
}
export function finishElement(el: HTMLElement, props: Props, isSignal: (v: unknown) => boolean) {
  validateContent(el.localName, props, el)
  if (props.popover != null) listenPopover(el)
  if (el.localName === 'form') listenForm(el as HTMLFormElement)
  if (props.dangerouslySetInnerHTML != null || el.localName === 'noscript') {
    keepContent(el)
  }
  if (isField(el.localName)) {
    let resolved = props
    for (const key of fieldProps) {
      const value = resolved[key]
      if (!isSignal(value)) continue
      if (resolved === props) resolved = { ...props }
      resolved[key] = value.value
    }
    finishField(el as HTMLInputElement, resolved)
  }
}
export function releaseElement(el: HTMLElement) {
  if (el.localName === 'form') releaseForm(el as HTMLFormElement)
  setRef(el)
  releaseField(el as HTMLInputElement)
  releaseEvents(el)
}
export function setProp(el: HTMLElement, name: string, value: any, prev: any) {
  if (name === 'suppressHydrationWarning' || name === 'suppressContentEditableWarning' || !validName(name))
    return
  if (name === 'action' || name === 'formAction') formAction(el, value)
  if (
    isHydrating(el) &&
    name !== 'ref' &&
    !name.startsWith('on') &&
    deferAttribute(el, () => setProp(el, name, value, prev))
  )
    return
  if (
    name === 'className' &&
    typeof value === 'string' &&
    el.namespaceURI === 'http://www.w3.org/1999/xhtml'
  ) {
    el.className = value
  } else if (name === 'ref') {
    setRef(el, value)
  } else if (name === 'innerHTML' || name === 'innerText' || name === 'textContent') {
    return
  } else if (
    el.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
    el.localName.includes('-') &&
    name !== 'style' &&
    name !== 'dangerouslySetInnerHTML'
  ) {
    if (name.startsWith('on')) {
      setEvent(el, name, value)
      if (typeof value === 'function') {
        if (name in el) (el as any)[name] = null
        else el.removeAttribute(name)
        return
      }
    }
    if (name in el) (el as any)[name] = value
    else if (value == null || value === false || typeof value === 'function' || typeof value === 'symbol')
      el.removeAttribute(name)
    else el.setAttribute(name, value === true ? '' : '' + value)
  } else if (/^on[A-Z]/.test(name)) {
    setEvent(el, name, value)
  } else if (name === 'style') {
    validateStyle(value)
    if (development && prev && value) validateStyleUpdate(el, prev, value)
    for (const k in prev) if (!(k in (value ?? {}))) setStyle(el, k, '')
    for (const k in value) if (prev?.[k] !== value[k]) setStyle(el, k, value[k])
  } else if (name === 'dangerouslySetInnerHTML') {
    if ((value == null || (typeof value === 'object' && '__html' in value)) && value?.__html !== prev?.__html)
      el.innerHTML = value?.__html ?? ''
  } else if ((name === 'name' || name === 'type') && el.localName === 'input') {
    return
  } else if (
    (name === 'defaultValue' || name === 'defaultChecked' || name === 'value' || name === 'checked') &&
    isField(el.localName)
  ) {
    // Defer until type, step, bounds and option children are in place.
    return
  } else if (name === 'selected' || name === 'multiple' || name === 'muted') {
    ;(el as any)[name] = !!value
  } else if (name === 'value' && typeof value === 'boolean') {
    el.setAttribute(name, '' + value)
  } else if (/^on./i.test(name)) {
    return
  } else {
    const rendered = attributeValue(name, value, el.localName)
    name = attributeName(name)
    if (rendered == null) el.removeAttribute(name)
    else {
      // Keep native Trusted Types intact at DOM sinks. URL sanitization
      // still takes precedence if it changed the attribute's value.
      let attr = rendered
      if (typeof value === 'object') {
        const types = (globalThis as any).trustedTypes
        const url =
          /^(href|src|xlink:href|action|formaction)$/i.test(name) ||
          (name === 'data' && el.localName === 'object')
        // URL checks and DOMString conversion use different coercion hints.
        // A mutable object must never swap in an unchecked second value.
        if (url || types) {
          const domString = String(value)
          if (domString === rendered) {
            const trusted = types?.isHTML?.(value) || types?.isScriptURL?.(value) || types?.isScript?.(value)
            attr = trusted ? value : domString
          }
        }
      }
      if (name === 'xlink:href') el.setAttributeNS('http://www.w3.org/1999/xlink', name, attr)
      else el.setAttribute(name, attr)
    }
  }
}
