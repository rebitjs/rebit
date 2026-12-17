import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { template } from 'rebitjs/template'
import { c } from 'rebitjs/compiler-runtime'
import { keyed as keyedViews, signal } from 'rebitjs/signals'
import * as R from 'rebitjs'
import { createRoot } from 'rebitjs/client'
import { flushSync } from 'rebitjs/dom'

// Adapt the noop renderer's partial-yield scenario to a real DOM container.
// The host controls only the renderer's scheduling decisions.
const { window } = new JSDOM('<main></main>')
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Event', 'Text', 'DocumentFragment'])
  globalThis[name] = window[name]
const jobs = []
let budget = Infinity
function flush() {
  let n = 0
  while (jobs.length) {
    if (++n > 100) throw Error('Scheduler failed to settle')
    jobs.shift()()
  }
}
R.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.configureScheduler({
  post: job => jobs.push(job), background: job => jobs.push(job),
  requestPaint() {}, shouldYield: () => budget-- <= 0, flush,
})
const h = R.createElement
const container = document.querySelector('main')
const root = createRoot(container)
const effects = []
const renders = []
function Row({ label }) {
  renders.push(label)
  R.useLayoutEffect(() => {
    effects.push('mount ' + label)
    return () => { effects.push('unmount ' + label) }
  }, [label])
  return h('span', { title: label }, label)
}
function List({ value }) {
  return [1, 2, 3].map(i => h(Row, { key: i, label: value + i }))
}
function render(value) { root.render(h(List, { value })) }
try {
  budget = 2
  R.startTransition(() => render('pending'))
  while (jobs.length && !renders.length) jobs.shift()()
  assert.deepEqual(renders, ['pending1'])
  assert.deepEqual(effects, [])
  assert.equal(container.childNodes.length, 0, 'Initial transition exposed an incomplete list')
  budget = Infinity
  flushSync(() => render('a'))
  flush()
  assert.ok(effects.every(event => !event.includes('pending')))
  assert.equal(container.textContent, 'a1a2a3')
  const original = container.firstChild
  effects.length = renders.length = 0
  budget = 2
  R.startTransition(() => render('b'))
  while (jobs.length && !renders.length) jobs.shift()()
  assert.deepEqual(renders, ['b1'])
  assert.deepEqual(effects, [])
  assert.equal(container.textContent, 'a1a2a3')
  assert.equal(container.firstChild, original)
  assert.equal(original.title, 'a1')
  budget = Infinity
  flushSync(() => render('c'))
  flush()
  assert.equal(container.textContent, 'c1c2c3')
  assert.ok(effects.every(event => !event.includes(' b')))
  assert.equal(original.title, 'c1')
  budget = 2
  renders.length = effects.length = 0
  R.startTransition(() => render('d'))
  while (jobs.length && !renders.length) jobs.shift()()
  assert.equal(container.textContent, 'c1c2c3')
  budget = Infinity
  flushSync(() => render('d'))
  flush()
  assert.equal(container.textContent, 'd1d2d3')
  assert.equal(original.title, 'd1')
  assert.equal(effects.filter(event => event === 'mount d1').length, 1)
  function keyed(keys, label) {
    root.render(h(ListWithKeys, { keys, label }))
  }
  function ListWithKeys({ keys, label }) {
    return keys.map(i => h(Row, { key: i, label: label + i }))
  }
  function yieldRender(keys, label) {
    budget = 2
    renders.length = effects.length = 0
    R.startTransition(() => keyed(keys, label))
    while (jobs.length && !renders.length) jobs.shift()()
    assert.deepEqual(renders, [label + keys[0]])
    assert.deepEqual(effects, [], 'An interrupted render committed effects')
    budget = Infinity
  }
  flushSync(() => root.render(null))
  flush()
  yieldRender([1, 2, 3], 'start')
  assert.equal(container.childNodes.length, 0)
  flush()
  assert.equal(container.textContent, 'start1start2start3')
  assert.deepEqual(effects, ['mount start1', 'mount start2', 'mount start3'])
  const nodes = [...container.children]
  for (const keys of [[3, 1, 2], [1, 3], [4, 2, 1], [4, 5]]) {
    yieldRender(keys, 'cancel')
    assert.ok(nodes.every((node, i) => node === container.children[i]), 'A partial list changed host identity')
    assert.equal(container.textContent, 'start1start2start3')
    flushSync(() => keyed([1, 2, 3], 'start'))
    flush()
    assert.ok(nodes.every((node, i) => node === container.children[i]))
    assert.deepEqual(effects, [], 'A cancelled render disturbed committed effects')
  }
  yieldRender([3, 4, 1], 'finish')
  assert.equal(container.textContent, 'start1start2start3')
  flush()
  assert.equal(container.textContent, 'finish3finish4finish1')
  assert.equal(container.firstChild, nodes[2])
  assert.equal(container.lastChild, nodes[0])
  const compiled = template(['output', [['title', 0]], [1]])
  const refs = []
  const ref = label => node => {
    refs.push('attach ' + label)
    return () => refs.push('detach ' + label)
  }
  const firstRef = ref('old'), nextRef = ref('next')
  let read, cache, memo
  function Compiled({ label }) {
    read = R.useEffectEvent(() => label)
    cache = c(1)
    cache[0] = label
    memo = R.useMemo(() => ({ label }), [label])
    return compiled([label, label])
  }
  function Screen({ label }) {
    return h('section', { ref: label === 'old' ? firstRef : nextRef },
      h(Compiled, { label }), h(Row, { label }))
  }
  const screen = label => root.render(h(Screen, { label }))
  flushSync(() => screen('old'))
  flush()
  const output = container.querySelector('output')
  const savedMemo = memo
  assert.equal(output.title, 'old')
  budget = 2
  R.startTransition(() => screen('next'))
  while (jobs.length && budget >= 0) jobs.shift()()
  assert.equal(output.title, 'old')
  assert.equal(output.textContent, 'old')
  assert.equal(read(), 'old')
  assert.deepEqual(refs, ['attach old'])
  budget = Infinity
  flushSync(() => screen('old'))
  flush()
  assert.equal(cache[0], 'old')
  assert.equal(memo, savedMemo)
  assert.deepEqual(refs, ['attach old'])
  flushSync(() => screen('next'))
  flush()
  assert.equal(output.textContent, 'next')
  assert.equal(read(), 'next')
  assert.deepEqual(refs, ['attach old', 'detach old', 'attach next'])
  let value = 0
  const subscribe = () => () => {}
  const snapshot = () => value
  function Observer({ id, label }) {
    const n = R.useSyncExternalStore(subscribe, snapshot)
    renders.push(label + id + n)
    R.useLayoutEffect(() => { effects.push(container.textContent) })
    return h('span', null, label + n)
  }
  function Pair({ label }) {
    return [1, 2].map(id => h(Observer, { key: id, id, label }))
  }
  const pair = label => root.render(h(Pair, { label }))
  flushSync(() => pair('a'))
  flush()
  budget = 2
  renders.length = effects.length = 0
  R.startTransition(() => pair('b'))
  while (jobs.length && !renders.length) jobs.shift()()
  assert.deepEqual(renders, ['b10'])
  assert.equal(container.textContent, 'a0a0')
  value = 1 // The store changes between siblings without notifying a listener.
  budget = Infinity
  flush()
  assert.deepEqual(effects, ['b1b1', 'b1b1'])
  assert.equal(container.textContent, 'b1b1')
  const member = template(['b', [['key', 0]], [1]])
  const rows = keyedViews(item => member([item.name, item.name]))
  const group = template(['article', [], [0]])
  const list = [...'abcd'].map(name => ({ name }))
  const binding = signal('old'), replacement = signal('new')
  const classRef = R.createRef()
  const lifecycle = []
  class Snapshot extends R.Component {
    getSnapshotBeforeUpdate(previous) {
      lifecycle.push(['snapshot', previous.name, this.props.name, container.querySelector('input').value])
      return previous.name
    }
    componentDidUpdate(previous, state, snapshot) {
      lifecycle.push(['update', snapshot, this.props.name])
    }
    render() {
      const { name, items, source } = this.props
      return h('div', null,
        h('input', { readOnly: true, value: name }),
        h('aside', { dangerouslySetInnerHTML: { __html: '<b>' + name + '</b>' } }),
        group([typeof items === 'string' ? items : rows(items)]),
        h('small', null, source))
    }
  }
  function Frame(props) {
    return h('section', null, h(Snapshot, { ...props, ref: classRef }), h(Row, { label: props.name }))
  }
  const frame = (items, name = 'old', source = binding) =>
    root.render(h(Frame, { name, items, source }))
  flushSync(() => frame(list))
  flush()
  const saved = [...container.querySelectorAll('article b')]
  const html = container.innerHTML
  for (const items of [[...list].reverse(), list.slice(1), 'text']) {
    lifecycle.length = 0
    budget = 2
    R.startTransition(() => frame(items, 'new', replacement))
    while (jobs.length && budget >= 0) jobs.shift()()
    assert.equal(classRef.current.props.name, 'old')
    assert.equal(container.querySelector('input').value, 'old')
    assert.equal(container.innerHTML, html)
    assert.deepEqual(lifecycle, [])
    budget = Infinity
    flushSync(() => frame(list))
    flush()
    assert.equal(container.innerHTML, html)
    assert.ok(saved.every((node, i) => container.querySelectorAll('article b')[i] === node))
    assert.deepEqual(lifecycle, [['snapshot', 'old', 'old', 'old'], ['update', 'old', 'old']])
  }
  flushSync(() => { binding.value = 'active' })
  assert.equal(container.querySelector('small').textContent, 'active')
  lifecycle.length = 0
  R.startTransition(() => frame([...list].reverse(), 'new', replacement))
  flush()
  assert.equal(container.querySelector('article').textContent, 'dcba')
  assert.equal(container.querySelector('small').textContent, 'new')
  assert.deepEqual(lifecycle, [['snapshot', 'old', 'new', 'old'], ['update', 'old', 'new']])
  const title = signal('present')
  const prop = label => root.render(h('span', { title: label }, 'active'))
  flushSync(() => prop(title))
  R.startTransition(() => prop(null))
  flush()
  assert.equal(container.firstChild.hasAttribute('title'), false)
  R.startTransition(() => prop(title))
  flush()
  assert.equal(container.firstChild.title, 'present')
  root.unmount()
  flush()
  assert.equal(container.childNodes.length, 0)
  console.log('Interrupted DOM render retained the committed tree and cancelled stale effects')
} finally { window.close() }
