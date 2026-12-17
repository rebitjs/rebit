import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('<main/>', { pretendToBeVisual: true })
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Event', 'Text', 'DocumentFragment'])
  globalThis[name] = window[name]

// In this process both renderers run on the pinned upstream mock clock.
// React DOM captures the scheduler on first import. All updates below go
// through the public DOM roots, including the urgent interruption.
const require = createRequire(import.meta.url)
const clock = require('scheduler/unstable_mock')
const id = require.resolve('scheduler')
const saved = require.cache[id]
require.cache[id] = require.cache[require.resolve('scheduler/unstable_mock')]
const client = await import('react-dom/client')
if (saved) require.cache[id] = saved
else delete require.cache[id]
const Rebit = await import('rebitjs')
Rebit.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.configureScheduler({
  post: job => clock.unstable_scheduleCallback(clock.unstable_NormalPriority, job),
  background: job => clock.unstable_scheduleCallback(clock.unstable_LowPriority, job),
  requestPaint: clock.unstable_requestPaint,
  shouldYield: clock.unstable_shouldYield,
  flush: clock.unstable_flushAllWithoutAsserting,
})
const turn = () => new Promise(resolve => setImmediate(resolve))
async function drain() {
  for (let i = 0; i < 30; i++) {
    await turn()
    clock.unstable_flushAllWithoutAsserting()
    await turn()
    if (!clock.unstable_hasPendingWork()) {
      clock.unstable_clearLog()
      return
    }
  }
  throw Error('Scheduler did not settle')
}
async function run(R, { createRoot }, { flushSync }) {
  const box = document.querySelector('main')
  const h = R.createElement
  const trace = []
  let set
  function Row({ n, id }) {
    clock.log(n + id)
    R.useLayoutEffect(() => {
      trace.push('mount ' + n + id)
      return () => { trace.push('cleanup ' + n + id) }
    }, [n])
    return h('span', { title: String(n) }, n + id)
  }
  function rows(n) {
    return ['x', 'y'].map(id => h(Row, { key: id, n, id }))
  }
  function Screen({ initial }) {
    const [n, update] = R.useState(initial)
    set = update
    return rows(n ?? 1)
  }
  class ClassScreen extends R.Component {
    state = { n: 1 }
    render() {
      set = action => this.setState(s => ({
        n: typeof action === 'function' ? action(s.n) : action,
      }), () => trace.push('callback ' + this.state.n))
      return rows(this.state.n)
    }
  }
  for (const [View, initial] of [[Screen, 1], [Screen, null], [ClassScreen, 1]]) {
    for (const urgent of [n => (n ?? 1) * 3, 5, undefined]) {
      const root = createRoot(box)
      flushSync(() => root.render(h(View, { initial })))
      await drain()
      const first = box.firstChild
      const read = phase => trace.push([phase, box.textContent, first.title, first === box.firstChild])
      R.startTransition(() => set(n => (n ?? 1) + 2))
      await turn()
      clock.unstable_flushNumberOfYields(1)
      assert.deepEqual(clock.unstable_clearLog(), ['3x'])
      read('yield')
      if (urgent !== undefined) {
        flushSync(() => set(urgent))
        read('sync')
      }
      await drain()
      read('settled')
      root.unmount()
      await drain()
    }
  }
  function Priority() {
    const [value, update] = R.useState('A')
    set = update
    const deferred = R.useDeferredValue(value)
    R.useLayoutEffect(() => { trace.push(['commit', value, deferred]) })
    return h('button', {
      onMouseMove: () => update(v => v + 'M'),
      onClick: () => update(v => v + 'C'),
    }, value + '/' + deferred)
  }
  const root = createRoot(box)
  flushSync(() => root.render(h(Priority)))
  await drain()
  R.startTransition(() => set('B'))
  await drain()
  const button = box.querySelector('button')
  button.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true }))
  await turn()
  trace.push(['before click', box.textContent])
  button.click()
  await turn()
  trace.push(['discrete', box.textContent])
  await drain()
  trace.push(['continuous', box.textContent])
  button.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true }))
  flushSync(() => set(v => v + 'F'))
  trace.push(['flush', box.textContent])
  await drain()
  button.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true }))
  await drain()
  trace.push(['move', box.textContent])
  root.unmount()
  await drain()
  return trace
}
try {
  const expected = await run(await import('react'), client, await import('react-dom'))
  const received = await run(Rebit, await import('rebitjs/client'), await import('rebitjs/dom'))
  assert.deepEqual(received, expected)
  console.log('Deterministic transition, interruption and rebase traces matched React DOM')
} finally { window.close() }
