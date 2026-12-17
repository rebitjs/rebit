import { prerenderStream, version, type Postponed } from './server.js'
import type { Child } from './jsx-runtime.js'
export { version }
export async function prerender(node: Child, options?: Parameters<typeof prerenderStream>[1]) {
  const prelude = await prerenderStream(node, options)
  return { prelude, postponed: prelude.postponed ?? null }
}
export async function resumeAndPrerender(
  node: Child,
  state: Postponed,
  options?: Parameters<typeof prerenderStream>[1]
) {
  const prelude = await prerenderStream(node, options, state)
  return { prelude, postponed: prelude.postponed ?? null }
}
export async function resumeAndPrerenderToNodeStream(
  node: Child,
  state: Postponed,
  options?: Parameters<typeof prerenderStream>[1]
) {
  return toNode(await resumeAndPrerender(node, state, options))
}
export async function prerenderToNodeStream(node: Child, options?: Parameters<typeof prerenderStream>[1]) {
  // Start observing suspended resources before yielding to the module loader.
  // A signal can abort the request during that first yield.
  return toNode(await prerender(node, options))
}
async function toNode({ prelude, postponed }: Awaited<ReturnType<typeof prerender>>) {
  const moduleName = 'node:stream'
  const { Readable } = await import(/* @vite-ignore */ moduleName)
  return { prelude: Readable.fromWeb(prelude), postponed }
}

export default { version, prerender, prerenderToNodeStream, resumeAndPrerender, resumeAndPrerenderToNodeStream }
