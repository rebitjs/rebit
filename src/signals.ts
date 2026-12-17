export { useSignal, useComputed } from './signal-hooks.js'
import { Cell, exchangeIndex, keyedLists, runtime } from './runtime.js'
import type { VNode } from './jsx-runtime.js'
export interface ReadonlySignal<T> { readonly value: T }
export interface Signal<T> extends ReadonlySignal<T> { value: T }
// Wasm exports are immutable. Let bundlers drop unused lookups without
// wrapping the exported functions on each call.
const wasmExport = (name: string) => runtime[name]
export const signal: <T>(initial: T) => Signal<T> = /* @__PURE__ */ wasmExport('signal')
export function cell<T>(initial: T): Signal<T> { return new Cell(initial) as Signal<T> }
export const computed: <T>(compute: () => T) => ReadonlySignal<T> = /* @__PURE__ */ wasmExport('computed')
// Let MoonBit restore the outer reactive scope before propagating a user error.
export function untracked<T>(fn: () => T): T {
  let result!: T, failure: { error: unknown } | undefined
  runtime.untracked(() => {
    try { result = fn() }
    catch (error) { failure = { error } }
  })
  if (failure) throw failure.error
  return result
}
// Keep the callback in JS. The scheduler still owns nesting and commit order.
export function batch<T>(fn: () => T): T {
  runtime.beginBatch()
  try { return fn() }
  finally { runtime.endBatch() }
}
export const effect: (fn: () => void | (() => void)) => () => void = /* @__PURE__ */ wasmExport('effect')

// For immutable records with stable keys and reactive fields. Only retain
// the current list. Appends and contiguous edits need no identity index.
export function keyed<T extends object>(view: (item: T) => VNode): (items: readonly T[]) => VNode[] {
  let previous: readonly T[] = []
  let views: VNode[] = []
  function remember(items: readonly T[], output: VNode[]) {
    previous = items.slice()
    // Share the private view cache with the renderer. The caller owns the
    // returned array and can reorder it independently of either snapshot.
    views = output.slice()
    if (output.length) keyedLists.set(output, views)
    return output
  }
  function create(item: T) {
    const node = view(item)
    if (node.key == null || (node.key === '' && typeof node.type === 'object'))
      throw new Error('keyed() needs a stable JSX key on the returned element')
    return node
  }
  return items => {
    let start = 0, end = items.length, oldEnd = previous.length
    const limit = Math.min(end, oldEnd)
    while (start < limit && items[start] === previous[start]) start++
    if (start === end && end === oldEnd) {
      // The public array may be edited even when the snapshot is unchanged.
      const output = views.slice()
      if (end) keyedLists.set(output, views)
      return output
    }
    const other = end === oldEnd ? exchangeIndex(previous, items, start) : -1
    if (other >= 0) {
      const output = views.slice()
      output[start] = views[other]
      output[other] = views[start]
      return remember(items, output)
    }
    while (end > start && oldEnd > start && items[end-1] === previous[oldEnd-1]) {
      end--
      oldEnd--
    }
    const output = new Array<VNode>(items.length)
    for (let i=0; i<start; i++) output[i] = views[i]
    for (let i=end; i<items.length; i++) output[i] = views[oldEnd + i - end]
    if (start === oldEnd) {
      for (let i=start; i<end; i++) output[i] = create(items[i])
    } else if (start < end) {
      const cache = new Map<T,VNode>()
      for (let i=start; i<oldEnd; i++)
        if (i >= end || previous[i] !== items[i]) cache.set(previous[i], views[i])
      for (let i=start; i<end; i++) {
        const item = items[i]
        output[i] = i < oldEnd && previous[i] === item ? views[i] : cache.get(item) ?? create(item)
      }
    }
    return remember(items, output)
  }
}
