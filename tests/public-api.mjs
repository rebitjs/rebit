import assert from 'node:assert/strict'
import * as React from 'react'
import * as Rebit from 'rebitjs'
import entries from './upstream/entries.cjs'
import { createRequire } from 'node:module'
import { aliases } from 'rebitjs/compiler'
import { JSDOM } from 'jsdom'

const dev = process.env.NODE_ENV !== 'production'
const require = createRequire(import.meta.url)
for (const name of ['react', 'react-dom']) {
  for (const subpath of Object.keys(require(name + '/package.json').exports)) {
    if (subpath === './package.json') continue
    const path = name + subpath.slice(1)
    const alias = aliases.find(({ find }) => find.test(path))
    assert.ok(alias, 'Missing Vite alias for ' + path)
    assert.equal(path.replace(alias.find, alias.replacement), entries[path], path)
  }
}
const publicNames = entry => Object.keys(entry)
  .filter(key => !/^(module\.exports$|unstable_|__)/.test(key) && entry[key] !== undefined)
  .sort()
for (const [name, mapped] of Object.entries(entries)) {
  if (name === 'react/react.react-server') continue
  const expected = await import(name)
  const actual = await import(mapped)
  const extensions = name === 'react' ? ['useComputed', 'useSignal'] : []
  assert.deepEqual(publicNames(actual), [...publicNames(expected), ...extensions].sort(), name)
  assert.deepEqual(publicNames(actual.default), publicNames(expected.default), name + ' default')
  for (const key of publicNames(expected.default)) {
    assert.equal(typeof actual.default[key], typeof expected.default[key], name + '.default.' + key)
    if (expected.default[key] === expected[key]) assert.equal(actual.default[key], actual[key], name + '.' + key)
  }
  for (const key of Object.keys(expected)) {
    if (/^(module\.exports$|unstable_|__)/.test(key)) continue
    assert.ok(key in actual, name + '.' + key)
    assert.equal(typeof actual[key], typeof expected[key], name + '.' + key)
    if (typeof expected[key] === 'symbol') {
      assert.equal(actual[key], expected[key], name + '.' + key)
      assert.equal(Rebit.createElement(actual[key]).type, expected[key])
    }
  }
  if (expected.version) assert.equal(actual.version, expected.version)
  if (name.startsWith('react-dom/server')) {
    function pending(R, server) {
      const promise = new Promise(() => {})
      const node = R.createElement(R.Suspense, null, R.createElement(() => { throw promise }))
      const html = server.renderToString(node)
      return [html.includes('<!--$!-->'), html.match(/renderTo(Readable|Pipeable)Stream/)?.[0]]
    }
    assert.deepEqual(pending(Rebit, actual), pending(React, expected), name + ' Suspense diagnostic')
  }
}

async function sample(api, dom, server, runtime) {
  const h = api.createElement
  const ref = api.createRef()
  function Defaults() { return null }
  Defaults.defaultProps = { count: 42 }
  class ClassDefaults extends api.Component {
    static defaultProps = Defaults.defaultProps
    render() { return String(this.props.count) }
  }
  const created = h(Defaults, { key: 'defaults' })
  const cloned = api.cloneElement(created, { count: undefined, __self: 1, __source: 2 })
  const context = api.createContext('default')
  assert.equal(context.Provider, context)
  const wrappers = [api.memo(() => null), api.forwardRef((_, ref) => ref), api.lazy(() => {}), context, context.Consumer]
  const original = h('span', { key: 12, ref, title: 'old' }, 'a', 'b')
  const copy = api.cloneElement(original, { title: 'new', key: 'other', ref: undefined })
  const keyed = h('em', { key: 'a//b=c:' })
  const mapped = api.Children.map([keyed], child => [child, api.cloneElement(child, { key: 'x/y' })])
  const errors = []
  for (const fail of [() => api.cloneElement(null), () => api.Children.only([keyed])]) {
    try { fail() } catch (error) { errors.push([error.name, error.message]) }
  }
  const portal = dom.createPortal('text', { nodeType: 1 }, 3)
  let calls = 0
  const cached = api.cache(() => ++calls)
  const sync = server.renderToString(h(() => h('p', null, String(cached()) + cached() + String(api.cacheSignal()))))
  const asyncValue = api.cache(async label => label + ++calls)
  const stream = label => server.renderToReadableStream(h(() => api.use(asyncValue(label))))
  const results = await Promise.all(['one', 'two'].map(async label => new Response(await stream(label)).text()))
  return {
    defaults: [created.props, runtime.jsx(Defaults, {}).props, cloned.props, Object.getOwnPropertyNames(cloned.props),
      server.renderToString(runtime.jsx(ClassDefaults, {}))],
    refSealed: Object.isSealed(ref),
    descriptors: Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(original)).map(([key, attr]) =>
      [key, [attr.enumerable, attr.configurable, attr.writable, !!attr.get, !!attr.set]])),
    keys: Object.keys(original).sort(), props: Object.keys(original.props), key: original.key,
    frozen: [original, original.props, original.props.children].map(Object.isFrozen),
    copied: [copy.props.title, copy.key, copy.props.ref === ref],
    traversal: [errors, mapped.map(child => child.key), mapped[0].props === keyed.props,
      Object.getOwnPropertyDescriptor(keyed.props, 'key')?.get?.isReactWarning],
    wrappers: wrappers.map(x => [x.$$typeof, typeof x, Object.keys(x), Object.isExtensible(x)]),
    children: api.Children.toArray([original, [copy]]).map(v => v.key),
    portal: { ...portal }, sync, results, calls,
  }
}
assert.deepEqual(await sample(Rebit, await import('rebitjs/dom'), await import('rebitjs/server'), await import('rebitjs/jsx-runtime')),
  await sample(React, await import('react-dom'), await import('react-dom/server'), await import('react/jsx-runtime')))

{
  const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true })
  for (const key of ['window','document','Node','HTMLElement','Element','Event','Text','DocumentFragment'])
    globalThis[key] = window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = dev
  async function trace(R, client) {
    const log = []
    const root = client.createRoot(document.querySelector('main'))
    const ref = node => { log.push(node ? 'attach' : 'detach') }
    function Child({ value }) {
      log.push('render ' + value)
      const [n] = R.useState(() => { log.push('init'); return 1 })
      R.useLayoutEffect(() => { log.push('layout'); return () => log.push('clear layout') }, [])
      R.useEffect(() => { log.push('passive'); return () => log.push('clear passive') }, [])
      return R.createElement('b', { ref }, value + n)
    }
    for (const value of [1, 2]) {
      await R.act(() => root.render(R.createElement(R.StrictMode, null, R.createElement(Child, { value }))))
      log.push(document.body.textContent)
    }
    await R.act(() => root.unmount())
    return log
  }
  if (dev) assert.deepEqual(await trace(Rebit, await import('rebitjs/client')), await trace(React, await import('react-dom/client')))
  async function profiler(R, client, dom) {
    const phases = []
    let childCommit
    const root = client.createRoot(document.querySelector('main'))
    let update
    function Child() {
      const [n, set] = R.useState(0)
      update = set
      R.useLayoutEffect(() => {
        phases.push(['layout', n])
        if (n === 0) set(1)
      }, [n])
      return n
    }
    function onRender(id, phase, actual, base, start, end) {
      phases.push([id, phase])
      if (id === 'inner') childCommit = end
      else phases.push(['shared commit', end === childCommit])
      assert.ok(actual >= 0 && base >= 0 && end >= start)
    }
    const flush = dev ? R.act : dom.flushSync
    await flush(() => root.render(R.createElement(R.Profiler, { id: 'list', onRender },
      R.createElement(R.Profiler, { id: 'inner', onRender }, R.createElement(Child)))))
    await flush(() => { update(1); update(2) })
    await flush(() => root.unmount())
    return phases
  }
  for (const entry of ['profiling', 'client']) {
    const expected = await profiler(React, await import('react-dom/' + entry), await import('react-dom'))
    assert.equal(expected.some(([id]) => id === 'inner'), dev || entry === 'profiling')
    assert.deepEqual(await profiler(Rebit, await import('rebitjs/' + entry), await import('rebitjs/dom')), expected)
  }
  // Use a logical clock so the memoized child's contribution is exact.
  async function costs(R, client) {
    let time = performance.now()
    const now = Object.getOwnPropertyDescriptor(performance, 'now')
    Object.defineProperty(performance, 'now', { configurable: true, value: () => time })
    const root = client.createRoot(document.querySelector('main'))
    const flush = dev ? R.act : client.flushSync
    const values = []
    function onRender(id, phase, actual, base) { values.push([phase, Math.round(actual), Math.round(base)]) }
    const Heavy = R.memo(function Heavy() { time += 4; return 'heavy' })
    function Light() { time += 3; return 'light' }
    function View({ show }) {
      time += 2
      return R.createElement('div', null, show && R.createElement(Heavy), R.createElement(Light))
    }
    try {
      for (const show of [true, true, false]) {
        await flush(() => root.render(R.createElement(R.Profiler, { id: 'cost', onRender }, R.createElement(View, { show }))))
      }
      await flush(() => root.unmount())
      return values
    } finally {
      if (now) Object.defineProperty(performance, 'now', now)
      else delete performance.now
    }
  }
  const expected = await costs(React, await import('react-dom/profiling'))
  assert.deepEqual(expected, [['mount', 9, 9], ['update', 5, 9], ['update', 5, 5]])
  assert.deepEqual(await costs(Rebit, await import('rebitjs/profiling')), expected)
  window.close()
}
console.log('Public APIs and SSR parity passed in ' + (dev ? 'development with StrictMode' : 'production'))
// React's edge entry keeps a MessageChannel alive in Node.
process.exit(0)
