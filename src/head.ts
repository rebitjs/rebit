import type { Props } from './jsx-runtime.js'

export type HintOptions = {
  as?: string
  crossOrigin?: string
  integrity?: string
  nonce?: string
  type?: string
  media?: string
  referrerPolicy?: string
  fetchPriority?: string
  imageSizes?: string
  imageSrcSet?: string
  precedence?: string
}
export type Resource = { tag: string; props: Props; key?: string }
const url = (value: any): value is string => typeof value === 'string' && value.length !== 0
function cors(value: unknown) {
  return typeof value === 'string' ? (value === 'use-credentials' ? value : '') : undefined
}
function assetKey(as: string, href: string, set?: string, sizes?: string) {
  return as + ':' + (as === 'image' && set ? JSON.stringify([set, sizes]) : href)
}

export function hint(rel: string, href: string, options?: HintOptions): Resource | undefined {
  if (!url(href) || (rel === 'module' && options != null && typeof options !== 'object')) return
  const opts = options ?? {}
  let { as } = opts
  if (rel === 'preinit') {
    if (as !== 'style' && as !== 'script') return
    rel = as === 'style' ? 'stylesheet' : 'script'
  }
  if (rel === 'module' && as != null && as !== 'script') return
  const crossOrigin = as === 'font' ? '' : cors(opts.crossOrigin)
  if (rel === 'dns-prefetch') return { tag: 'link', props: { href, rel }, key: rel + ':' + href }
  if (rel === 'preconnect')
    return { tag: 'link', props: { rel, href, crossOrigin }, key: JSON.stringify([rel, href, crossOrigin]) }
  const attrs: Props = { crossOrigin }
  for (const name of ['integrity', 'nonce', 'fetchPriority'] as const) {
    if (typeof opts[name] === 'string') attrs[name] = opts[name]
  }
  if (rel === 'script' || rel === 'module') {
    return {
      tag: 'script',
      props: { src: href, async: true, type: rel === 'module' ? 'module' : undefined, ...attrs },
      key: assetKey(rel, href),
    }
  }
  if (rel === 'stylesheet') {
    return {
      tag: 'link',
      props: { rel, href, 'data-precedence': url(opts.precedence) ? opts.precedence : 'default', ...attrs },
      key: assetKey('style', href),
    }
  }
  if (rel === 'preload' && !url(as)) return
  if (rel === 'modulepreload' && (!url(as) || as === 'script')) as = undefined
  if (rel === 'preload') {
    for (const name of ['referrerPolicy', 'type', 'media'] as const)
      if (typeof opts[name] === 'string') attrs[name] = opts[name]
    if (as === 'image' && url(opts.imageSrcSet)) {
      attrs.imageSrcSet = opts.imageSrcSet
      if (url(opts.imageSizes)) attrs.imageSizes = opts.imageSizes
    }
  }
  const key = assetKey(
    rel === 'modulepreload' && !as ? 'module' : (as ?? 'script'),
    href,
    attrs.imageSrcSet,
    attrs.imageSizes
  )
  return {
    tag: 'link',
    props: { rel, href: attrs.imageSrcSet ? undefined : href, as, ...attrs },
    key: 'preload:' + key,
  }
}

// Only inert metadata and explicitly managed assets can move out of their
// original parent. Load/error handlers and itemProp require a local node.
export function hoist(tag: string, props: Props): Resource | undefined {
  if (props.itemProp != null) return
  if (tag === 'title' || tag === 'meta') return { tag, props }
  if (props.onLoad != null || props.onError != null) return
  if (tag === 'script' && props.async && typeof props.async !== 'function' && url(props.src))
    return { tag, props, key: assetKey(props.type === 'module' ? 'module' : 'script', props.src) }
  const { href, precedence, rel, ...rest } = props
  if (!url(href)) return
  if (tag === 'link' && url(rel) && rel.toLowerCase() !== 'stylesheet') return { tag, props }
  if (typeof precedence !== 'string') return
  const key = assetKey('style', href)
  if (tag === 'style')
    return {
      tag,
      props: {
        'data-precedence': precedence,
        'data-href': href,
        children: props.children,
        nonce: props.nonce,
      },
      key,
    }
  if (tag === 'link' && rel === 'stylesheet' && props.disabled == null)
    return { tag, props: { rel, href, 'data-precedence': precedence, ...rest }, key }
}
export function imageHint(props: Props) {
  const { src, srcSet, sizes, loading, fetchPriority, crossOrigin, referrerPolicy } = props
  if (
    loading === 'lazy' ||
    fetchPriority === 'low' ||
    (!url(src) && !url(srcSet)) ||
    /^data:/i.test(src || '') ||
    /^data:/i.test(srcSet || '')
  )
    return
  return hint('preload', src || srcSet, {
    as: 'image',
    imageSrcSet: srcSet,
    imageSizes: sizes,
    fetchPriority,
    crossOrigin,
    referrerPolicy,
  })
}

export function inheritHint(resource: Resource, preload?: Props) {
  if (!preload) return resource
  const props = { ...resource.props }
  for (const name of ['integrity', 'crossOrigin', 'referrerPolicy'])
    if (props[name] == null && preload[name] != null) props[name] = preload[name]
  return { ...resource, props }
}
