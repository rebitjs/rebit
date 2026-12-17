import client, { type Container, type RootOptions } from './client.js'
import dom from './dom.js'
import { beginProfile, profileRoot } from './lifecycle.js'
import type { Child } from './jsx-runtime.js'

export * from './dom.js'

// Only roots created through this entry opt into production timing. A page
// may load both clients without enabling profiling on its ordinary roots.
function withProfiling(options?: RootOptions) {
  return { ...options, [profileRoot]: beginProfile }
}
export function createRoot(container: Container, options?: RootOptions) {
  return client.createRoot(container, withProfiling(options))
}
export function hydrateRoot(container: Container, children: Child, options?: RootOptions) {
  return client.hydrateRoot(container, children, withProfiling(options))
}
export default { ...dom, createRoot, hydrateRoot }
