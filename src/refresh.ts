import { current, type Scope } from './lifecycle.js'
import { flushUpdates } from './runtime.js'
import type { Component } from './jsx-runtime.js'

type Binding = {
  signature: string
  render: Component
  wrapper: Component
  instances: Set<Scope>
}
type Hot = { data: { bindings?: Map<string, Binding>; names?: string }; invalidate(): void }

export function bindRefresh(hot: Hot | undefined, name: string, signature: string, render: Component) {
  if (!hot) return render
  const bindings = hot.data.bindings ??= new Map()
  const previous = bindings.get(name)
  if (previous) {
    if (signature !== previous.signature) {
      hot.invalidate()
      return render
    }
    previous.render = render
    queueMicrotask(() => {
      for (const s of previous.instances) {
        s.refreshing = true
        s.retry?.()
      }
      flushUpdates()
    })
    return previous.wrapper
  }
  const binding: Binding = {
    signature, render, instances: new Set(),
    wrapper(...args: Parameters<Component>) {
      const s = current
      if (s && !s.root.server && !binding.instances.has(s)) {
        binding.instances.add(s)
        ;(s.disposers ??= []).push(() => { binding.instances.delete(s) })
      }
      const render = binding.render
      return render(...args)
    },
  }
  Object.defineProperty(binding.wrapper, 'name', { value: name })
  bindings.set(name, binding)
  return binding.wrapper
}
bindRefresh.accept = (hot: Hot, names: string) => {
  if (hot.data.names !== undefined && hot.data.names !== names) hot.invalidate()
  hot.data.names = names
}
