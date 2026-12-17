import { current, scope, slot, afterRender, attach, type Ref, type Scope } from './lifecycle.js'
import { renderFrame } from './scheduler.js'
import type { Child } from './jsx-runtime.js'

export interface ViewTransitionInstance {
  name: string
}
type Handler = (instance: ViewTransitionInstance, types: string[]) => void | (() => void)
type Style = string | Record<string, string>
export interface ViewTransitionProps {
  name?: string
  children?: Child
  ref?: Ref<ViewTransitionInstance>
  enter?: Style
  exit?: Style
  update?: Style
  share?: Style
  default?: Style
  onEnter?: Handler
  onExit?: Handler
  onUpdate?: Handler
  onShare?: Handler
}
export interface View {
  owner: Scope
  parent?: View
  props: ViewTransitionProps
  instance: ViewTransitionInstance
  elements: Set<HTMLElement>
}
const views = new Set<View>()
const hosts = new WeakMap<HTMLElement, View>()
let next = 0
export function ViewTransition(props: ViewTransitionProps) {
  const owner = scope()
  const view = (owner.view = slot<View>(() => {
    const instance = { name: props.name && props.name !== 'auto' ? props.name : 'rebit-' + ++next }
    const record: View = { owner, parent: owner.parent?.view, props, instance, elements: new Set() }
    if (!owner.root.server) {
      views.add(record)
      const binding: { clear?: () => void } = {}
      afterRender('layout', () => {
        if (props.ref) binding.clear = attach(props.ref, instance)
      })
      ;(owner.disposers ??= []).push(() => {
        views.delete(record)
        binding.clear?.()
      })
    }
    return record
  }))
  view.props = props
  if (props.name && props.name !== 'auto') view.instance.name = props.name
  return props.children
}
export function attachView(parent: Node, node: Node) {
  const view = current?.view
  if (!view || view.owner.container !== parent || node.nodeType !== 1) return
  const element = node as HTMLElement
  view.elements.add(element)
  hosts.set(element, view)
}
export function detachView(el: HTMLElement) {
  hosts.get(el)?.elements.delete(el)
  hosts.delete(el)
}

interface Frame {
  view: View
  props: ViewTransitionProps
  html: string
}
function snapshot() {
  const frames = new Map<string, Frame>()
  for (const view of views) {
    const html = Array.from(view.elements, el => el.outerHTML).join('')
    frames.set(view.instance.name, { view, props: view.props, html })
  }
  return frames
}
type Mode = 'Enter' | 'Exit' | 'Share' | 'Update'
function variant(props: ViewTransitionProps, mode: Mode, types: string[]) {
  const style = props[mode.toLowerCase() as 'enter' | 'exit' | 'update' | 'share'] ?? props.default
  if (!style || typeof style === 'string') return style
  for (const type of types) if (style[type]) return style[type]
  return style.default
}
function animate(update: () => void, types: string[]) {
  if (typeof document === 'undefined' || !document.startViewTransition) return update()
  const before = snapshot()
  const restore: (() => void)[] = [],
    cleanups: (() => void)[] = []
  const callbacks: (() => void)[] = []
  function prepare(frame: Frame, mode: Mode) {
    const { view, props } = frame
    const style = variant(props, mode, types)
    if (style === 'none') return
    let index = 0
    for (const node of view.elements) {
      const css = node.style
      const oldName = css.viewTransitionName,
        oldClass = css.getPropertyValue('view-transition-class')
      css.viewTransitionName = view.instance.name + (index ? '-' + index : '')
      if (style && style !== 'auto') css.setProperty('view-transition-class', style)
      index++
      restore.push(() => {
        css.viewTransitionName = oldName
        css.setProperty('view-transition-class', oldClass)
      })
    }
  }
  function notify(frame: Frame, mode: Mode) {
    if (variant(frame.props, mode, types) === 'none') return
    const handler = frame.props[`on${mode}`]
    if (handler)
      callbacks.push(() => {
        const dispose = handler(frame.view.instance, types)
        if (typeof dispose === 'function') cleanups.push(dispose)
      })
  }
  for (const old of before.values()) prepare(old, 'Exit')
  const animation = document.startViewTransition({
    types,
    update: async () => {
      // Restore author styles before reconciling and measuring the new tree.
      for (const undo of restore.splice(0).reverse()) undo()
      await renderFrame(update)
      const after = snapshot()
      for (const [name, old] of before) {
        const next = after.get(name)
        if (next && old.view !== next.view) notify(old, 'Share')
        else if (!next && (!old.view.parent || after.has(old.view.parent.instance.name))) notify(old, 'Exit')
      }
      for (const [name, next] of after) {
        const old = before.get(name)
        if (!old && next.view.parent && !before.has(next.view.parent.instance.name)) continue
        const mode = !old ? 'Enter' : old.view !== next.view ? 'Share' : 'Update'
        prepare(next, mode)
        if (old?.html !== next.html || mode !== 'Update') notify(next, mode)
      }
    },
  })
  const reset = () => {
    for (const undo of restore.splice(0).reverse()) undo()
  }
  animation.ready.then(() => {
    reset()
    for (const run of callbacks) run()
  }, reset)
  animation.finished.then(() => {
    for (const dispose of cleanups) dispose()
  }, reset)
}

let active: { types: Set<string>; jobs: Set<() => void> } | undefined
export function addTransitionType(type: string) {
  active?.types.add(type)
}
export function transitionWork<T>(action: () => T): T {
  if (active || typeof document === 'undefined' || !document.startViewTransition) return action()
  const frame = (active = { types: new Set<string>(), jobs: new Set<() => void>() })
  try {
    return action()
  } finally {
    active = undefined
    if (frame.jobs.size)
      animate(() => {
        for (const job of frame.jobs) job()
      }, [...frame.types])
  }
}
export function deferRender(job: () => void) {
  if (!active) return false
  active.jobs.add(job)
  return true
}
