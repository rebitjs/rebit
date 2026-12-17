import { isSignal } from './runtime.js'
import {
  attributeName,
  attributeValue,
  styleValue,
  validateContent,
  validateStyle,
  voidTags,
  validName,
} from './props.js'
import type { Props } from './jsx-runtime.js'
const escaped: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
}
export const escape = (v: unknown) => String(v).replace(/[&<>"']/g, c => escaped[c])
export const read = (v: any) => (isSignal(v) ? v.value : v)
function style(props: Props) {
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
// A custom element may define ordinary attributes starting with "on".
// Reserve browser event attributes when serializing to an HTML parser.
const eventAttributes = new Set(
  (
    'onabort onaddsourcebuffer onaddtrack onafterprint onanimationcancel onanimationend ' +
    'onanimationiteration onanimationstart onaudioprocess onauxclick onbeforeinput onbeforematch ' +
    'onbeforeprint onbeforetoggle onbeforeunload onblocked onblur onboundary onbufferedamountlow ' +
    'oncancel oncanplay oncanplaythrough onchange onclick onclose onclosing oncomplete onconnect ' +
    'onconnecting onconnectionstatechange oncontextlost oncontextmenu oncontextrestored ' +
    'oncontrollerchange oncopy oncuechange oncut ondataavailable ondatachannel ondblclick ' +
    'ondequeue ondevicechange ondevicemotion ondeviceorientation ondeviceorientationabsolute ' +
    'ondisconnect ondispose ondrag ondragend ondragenter ondragleave ondragover ondragstart ' +
    'ondrop ondurationchange onemptied onencrypted onend onended onenter onenterpictureinpicture ' +
    'onerror onexit onfinish onfocus onformdata onfullscreenchange onfullscreenerror ' +
    'ongamepadconnected ongamepaddisconnected ongatheringstatechange ongotpointercapture ' +
    'onhashchange onicecandidate onicecandidateerror oniceconnectionstatechange ' +
    'onicegatheringstatechange oninput oninvalid onkeydown onkeypress onkeystatuseschange onkeyup ' +
    'onlanguagechange onleavepictureinpicture onload onloadeddata onloadedmetadata onloadend ' +
    'onloading onloadingdone onloadingerror onloadstart onlostpointercapture onmark onmessage ' +
    'onmessageerror onmidimessage onmousedown onmouseenter onmouseleave onmousemove onmouseout ' +
    'onmouseover onmouseup onmute onnegotiationneeded onoffline ononline onopen ' +
    'onorientationchange onpagehide onpagereveal onpageshow onpageswap onpaste onpause ' +
    'onpayerdetailchange onpaymentmethodchange onplay onplaying onpointercancel onpointerdown ' +
    'onpointerenter onpointerleave onpointerlockchange onpointerlockerror onpointermove ' +
    'onpointerout onpointerover onpointerrawupdate onpointerup onpopstate onprocessorerror ' +
    'onprogress onratechange onreadystatechange onrejectionhandled onrelease onremove ' +
    'onremovesourcebuffer onremovetrack onreset onresize onresourcetimingbufferfull onresume ' +
    'onscroll onscrollend onsecuritypolicyviolation onseeked onseeking onselect ' +
    'onselectedcandidatepairchange onselectionchange onselectstart onshippingaddresschange ' +
    'onshippingoptionchange onshow onsignalingstatechange onslotchange onsourceclose ' +
    'onsourceended onsourceopen onstalled onstart onstatechange onstop onstorage onsubmit ' +
    'onsuccess onsuspend ontimeout ontimeupdate ontoggle ontonechange ontrack ontransitioncancel ' +
    'ontransitionend ontransitionrun ontransitionstart onunhandledrejection onunload onunmute ' +
    'onupdate onupdateend onupdatefound onupdatestart onupgradeneeded onversionchange ' +
    'onvisibilitychange onvoiceschanged onvolumechange onwaiting onwaitingforkey ' +
    'onwebkitanimationend onwebkitanimationiteration onwebkitanimationstart onwebkittransitionend ' +
    'onwheel '
  )
    .trim()
    .split(' ')
)
export function attribute(key: string, raw: any, tag: string) {
  const custom = tag.includes('-') && !/^(font-face|missing-glyph|annotation-xml|color-profile)/.test(tag)
  if (
    key === 'children' ||
    key === 'ref' ||
    key === 'key' ||
    key === 'dangerouslySetInnerHTML' ||
    key === 'suppressContentEditableWarning' ||
    key === 'suppressHydrationWarning' ||
    (key !== 'on' && /^on/i.test(key) && (!custom || eventAttributes.has(key.toLowerCase())))
  )
    return ''
  let value = read(raw)
  if (value == null || typeof value === 'function' || typeof value === 'symbol') return ''
  if (key === 'style') validateStyle(value)
  if (key === 'style' && !(value = style(value))) return ''
  const name =
    custom && key !== 'className'
      ? key
      : key === 'defaultValue'
        ? 'value'
        : key === 'defaultChecked'
          ? 'checked'
          : key === 'charSet'
            ? key
            : attributeName(key)
  if (!validName(name)) return ''
  if (custom && (value === false || typeof value === 'object')) return ''
  if (custom && value === true) value = ''
  value = attributeValue(key === 'defaultChecked' ? 'checked' : key, value, tag)
  if (value == null) return ''
  return ' ' + name + '="' + escape(value) + '"'
}

export function openTag(type: string, props: Props, selection?: unknown) {
  if (!/^[a-zA-Z][\w:.-]*$/.test(type)) throw Error('Invalid tag: ' + type)
  validateContent(type, props)
  let html = '<' + type
  const field = type === 'textarea' || type === 'select'
  for (const [name, value] of Object.entries(props)) {
    if (field && (name === 'value' || name === 'defaultValue')) continue
    if (type === 'option' && selection != null && name === 'selected') continue
    if (
      (name === 'defaultValue' && props.value != null) ||
      (name === 'defaultChecked' && props.checked != null)
    )
      continue
    html += attribute(name, value, type)
  }
  if (type === 'option' && selection != null) {
    const value = String(props.value ?? props.children)
    if ([selection].flat().some(item => String(item) === value)) html += ' selected=""'
  }
  if (voidTags.has(type)) return html + '/>'
  html += '>'
  return html
}
// Escaping a raw-text tag with HTML entities changes its contents. Break the
// HTML parser's opening and closing tag sequences using language escapes.
export function rawText(tag: string, content: unknown) {
  if (typeof content !== 'string') return ''
  return tag === 'script'
    ? content.replace(/(<\/?)(s)(?=cript)/gi, (_, start, s) => start + (s === 's' ? '\\u0073' : '\\u0053'))
    : content.replace(/(<\/?)(s)(?=tyle)/gi, (_, start, s) => start + (s === 's' ? '\\73 ' : '\\53 '))
}
export function contentFor(tag: string, props: Props) {
  const content = props.dangerouslySetInnerHTML
  const children = read(props.children)
  let result: string | undefined
  if (content != null) result = String(content.__html ?? '')
  else if (tag === 'textarea') result = escape(read(props.value ?? props.defaultValue ?? children ?? ''))
  else if (tag === 'script' || tag === 'style') return rawText(tag, children)
  else if (tag === 'title') {
    const title = Array.isArray(children) ? (children.length === 1 ? children[0] : null) : children
    return title == null ? '' : escape(title)
  }
  if (
    (tag === 'pre' || tag === 'listing' || tag === 'textarea') &&
    typeof (result ?? children) === 'string' &&
    (result ?? children).startsWith('\n')
  )
    return '\n' + (result ?? escape(children))
  return result
}
export function printTag(tag: string, props: Props) {
  const start = openTag(tag, props)
  return voidTags.has(tag) ? start : start + (contentFor(tag, props) ?? '') + '</' + tag + '>'
}

export type Script = string | { src: string; integrity?: string; crossOrigin?: string }
export type DocumentOptions = {
  identifierPrefix?: string
  nonce?: string | { script?: string; style?: string }
  bootstrapScriptContent?: string
  bootstrapScripts?: Script[]
  bootstrapModules?: Script[]
  importMap?: unknown
  onHeaders?: (headers: Record<string, string>) => void
  maxHeadersLength?: number
  progressiveChunkSize?: number
}
export function scriptNonce(options: DocumentOptions) {
  return typeof options.nonce === 'string' ? options.nonce : options.nonce?.script
}
export function bootstrap(options: DocumentOptions) {
  const nonce = scriptNonce(options)
  let scripts = '',
    hints = '',
    map = ''
  let id: string | undefined = '_' + (options.identifierPrefix ?? '') + 'R_'
  if (options.importMap != null)
    map = printTag('script', {
      type: 'importmap',
      nonce,
      children: JSON.stringify(options.importMap).replace(/</g, '\\u003c'),
    })
  if (options.bootstrapScriptContent !== undefined) {
    scripts += printTag('script', { nonce, id, children: options.bootstrapScriptContent })
    id = undefined
  }
  for (const module of [false, true])
    for (const entry of (module ? options.bootstrapModules : options.bootstrapScripts) ?? []) {
      const { src, integrity, crossOrigin } = typeof entry === 'string' ? { src: entry } : entry
      const attrs = {
        nonce,
        integrity,
        crossOrigin:
          typeof crossOrigin === 'string'
            ? crossOrigin === 'use-credentials'
              ? crossOrigin
              : ''
            : undefined,
      }
      hints += printTag('link', {
        rel: module ? 'modulepreload' : 'preload',
        as: module ? undefined : 'script',
        fetchPriority: 'low',
        ...attrs,
        href: src,
      })
      scripts += printTag('script', { type: module ? 'module' : undefined, src, ...attrs, id, async: true })
      id = undefined
    }
  return { scripts, hints: map + hints }
}
