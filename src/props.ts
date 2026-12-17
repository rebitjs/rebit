import { setEvent, releaseEvents, listenPopover } from './events.js'
import { fieldProps, finishField, isField, releaseField } from './fields.js'
import { formAction, listenForm, releaseForm } from './forms.js'
import { keepContent, deferAttribute, isHydrating } from './hydrate.js'
import { setRef } from './lifecycle.js'
import type { Props } from './jsx-runtime.js'

export const voidTags = new Set(
  'area base br col embed hr img input keygen link meta param source track wbr'.split(' ')
)
export function validateContent(tag: string, props: Props) {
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
  const result = '' + value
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
function setStyle(style: CSSStyleDeclaration, name: string, value: any) {
  if (name.startsWith('--')) style.setProperty(name, styleValue(name, value))
  else (style as any)[name] = styleValue(name, value)
}
export function finishElement(el: HTMLElement, props: Props, isSignal: (v: unknown) => boolean) {
  validateContent(el.localName, props)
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
    for (const k in prev) if (!(k in (value ?? {}))) setStyle(el.style, k, '')
    for (const k in value) if (prev?.[k] !== value[k]) setStyle(el.style, k, value[k])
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
