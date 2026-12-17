import assert from 'node:assert/strict'
import { getHeapSnapshot } from 'node:v8'
import { text } from 'node:stream/consumers'
import { JSDOM } from 'jsdom'
import { createElement as h, useEffect, useSyncExternalStore, useState, Suspense, use } from 'rebitjs'
import { createRoot, hydrateRoot } from 'rebitjs/client'
import { flushSync } from 'rebitjs/dom'
import { renderToString } from 'rebitjs/server'
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises'

const { window } = new JSDOM('<main/>', { pretendToBeVisual: true })
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Event', 'Text', 'DocumentFragment'])
  globalThis[name] = window[name]
const container = document.querySelector('main')
const nodes = []
const subscriptions = new Set()
const timers = new Set()
const subscribe = callback => {
  subscriptions.add(callback)
  return () => { subscriptions.delete(callback) }
}
const read = () => 1
function Resource({ promise }) {
  return use(promise)
}
function View({ promise }) {
  const count = useSyncExternalStore(subscribe, read, read)
  const [offset, set] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => set(n => n + 1), 60000)
    timers.add(timer)
    return () => { clearInterval(timer); timers.delete(timer) }
  }, [])
  return h('section', null,
    h('button', { onClick: () => set(n => n + 1) }, count + offset),
    promise ? h(Suspense, { fallback: 'pending' }, h(Resource, { promise })) : null)
}
async function cycle(hydrate) {
  let root
  if (hydrate) {
    container.innerHTML = renderToString(h(View))
    const button = container.firstElementChild.firstElementChild
    root = hydrateRoot(container, h(View))
    await turn()
    assert.equal(button, container.firstElementChild.firstElementChild)
  } else {
    root = createRoot(container)
    flushSync(() => root.render(h(View)))
  }
  const button = container.firstElementChild.firstElementChild
  nodes.push(new WeakRef(button))
  button.click()
  await turn()
  assert.equal(button.textContent, '2')
  const resource = Promise.withResolvers()
  flushSync(() => root.render(h(View, { promise: resource.promise })))
  assert.equal(subscriptions.size, 1)
  assert.equal(timers.size, 1)
  resource.resolve('done')
  for (let i = 0; i < 100 && container.textContent !== '2done'; i++) await delay(10)
  assert.equal(container.textContent, '2done')
  root.unmount()
  await turn()
  assert.equal(container.childNodes.length, 0)
  assert.equal(subscriptions.size, 0)
  assert.equal(timers.size, 0)
}
async function liveWasmObjects() {
  for (let i = 0; i < 3; i++) {
    await turn()
    global.gc()
  }
  // V8 exposes live WasmGC structs and arrays as object nodes. Count only
  // these, excluding compiled code and runtime type metadata. Keep the
  // snapshot in memory so the artifact never contains application data.
  const snapshot = JSON.parse(await text(getHeapSnapshot()))
  const { node_fields: fields, node_types: types } = snapshot.snapshot.meta
  const type = fields.indexOf('type')
  const name = fields.indexOf('name')
  let live = 0
  for (let i = 0; i < snapshot.nodes.length; i += fields.length) {
    if (types[type][snapshot.nodes[i + type]] === 'object' &&
        snapshot.strings[snapshot.nodes[i + name]].endsWith(' (wasm)')) live++
  }
  return live
}
try {
  assert.ok(global.gc, 'Use node --expose-gc')
  const counts = []
  for (let batch = 0; batch < 3; batch++) {
    for (let i = 0; i < 10; i++) await cycle(i % 2)
    counts.push(await liveWasmObjects())
  }
  console.log('Live WasmGC objects after each group of 10 cycles', counts)
  assert.ok(counts[0] > 0, 'V8 did not expose WasmGC objects in its heap snapshot')
  assert.ok(counts[2] <= counts[0], 'WasmGC objects retained across repeated mount and unmount cycles')
  if (process.env.REBIT_HEAP) {
    console.log(nodes.flatMap((ref, i) => ref.deref() ? [i] : []))
    const { writeHeapSnapshot } = await import('node:v8')
    writeHeapSnapshot(process.env.REBIT_HEAP)
  }
  const retained = nodes.filter(ref => ref.deref()).length
  assert.equal(retained, 0, 'Detached host buttons are still reachable')
  console.log(nodes.length + ' mount/hydrate cycles released buttons, timers and subscriptions')
} finally {
  for (const timer of timers) clearInterval(timer)
  window.close()
}
