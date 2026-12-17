import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true })
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Event', 'Text', 'DocumentFragment'])
  globalThis[name] = window[name]
globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function run(R, client, dom) {
  const box = document.querySelector('main')
  const h = R.createElement
  const log = []
  const store = new Set()
  let snapshot = 0
  const subscribe = job => { store.add(job); return () => store.delete(job) }
  const read = () => snapshot
  const Context = R.createContext('default')
  const Row = R.memo(function Row({ name }) {
    const value = R.useContext(Context)
    const n = R.useSyncExternalStore(subscribe, read)
    const [id] = R.useState(() => name)
    const effect = label => () => {
      log.push('start ' + label + id)
      return () => { log.push('stop ' + label + id) }
    }
    R.useInsertionEffect(effect('insertion'), [])
    R.useLayoutEffect(effect('layout'), [])
    R.useEffect(effect('passive'), [])
    return h('span', null, id + value + n)
  })
  for (let i = 0; i < 10; i++) {
    const root = client.createRoot(box)
    const list = (value, names) => h(Context.Provider, { value },
      h('div', null, names.map(name => h(Row, { name, key: name }))))
    await R.act(() => root.render(list('one', ['a', 'b'])))
    const first = box.querySelector('span')
    await R.act(() => root.render(list('two', ['b', 'a'])))
    assert.equal(first, box.querySelectorAll('span')[1])
    log.push(box.textContent)
    await R.act(() => {
      snapshot++
      for (const notify of [...store]) notify()
    })
    log.push(box.textContent)
    await R.act(() => root.render(list('three', ['a'])))
    assert.equal(store.size, 1)
    await R.act(() => root.unmount())
    assert.equal(store.size, 0)
    assert.equal(box.childNodes.length, 0)
  }
  const root = client.createRoot(box)
  let set
  function NumberView() {
    const [n, update] = R.useState(1)
    set = update
    R.useLayoutEffect(() => { log.push('commit ' + n) }, [n])
    return String(n)
  }
  await R.act(() => root.render(h(NumberView)))
  await R.act(() => {
    R.startTransition(() => set(n => n + 2))
    dom.flushSync(() => set(n => n * 3))
    log.push('sync ' + box.textContent)
  })
  log.push('settled ' + box.textContent)
  const pending = Promise.withResolvers()
  function Read() {
    const result = R.use(pending.promise)
    R.useEffect(() => { log.push('stale effect') }, [])
    return result
  }
  const view = children => h(R.Suspense, { fallback: 'loading' }, children)
  await R.act(() => root.render(view('ready')))
  await R.act(() => R.startTransition(() => root.render(view(h(Read)))))
  log.push('suspended ' + box.textContent)
  await R.act(() => dom.flushSync(() => root.render('replacement')))
  await R.act(async () => { pending.resolve('obsolete'); await pending.promise })
  log.push('replaced ' + box.textContent)
  function Deferred({ value }) {
    const deferred = R.useDeferredValue(value)
    R.useLayoutEffect(() => { log.push('deferred ' + value + '/' + deferred) })
    return deferred
  }
  await R.act(() => root.render(h(Deferred, { value: 'a' })))
  await R.act(() => {
    for (const value of ['b', 'c']) {
      dom.flushSync(() => root.render(h(Deferred, { value })))
      log.push('urgent ' + box.textContent)
    }
  })
  log.push('background ' + box.textContent)
  let start, optimistic
  function Actions() {
    const [busy, transition] = R.useTransition()
    const [value, append] = R.useOptimistic('idle', (s, a) => s + a)
    start = transition
    optimistic = append
    return String(busy) + ':' + value
  }
  await R.act(() => root.render(h(Actions)))
  for (const order of [[0, 1], [1, 0]]) {
    const waits = [Promise.withResolvers(), Promise.withResolvers()]
    for (const [i, wait] of waits.entries()) {
      await R.act(() => start(async () => { optimistic(i); await wait.promise }))
      log.push('start ' + box.textContent)
    }
    for (const i of order) {
      await R.act(async () => { waits[i].resolve(); await waits[i].promise })
      log.push('resolve ' + box.textContent)
    }
  }
  function Watch({ name }) {
    const listen = R.useCallback(job => {
      log.push('subscribe ' + name)
      const release = subscribe(job)
      return () => { log.push('unsubscribe ' + name); release() }
    }, [name])
    const value = R.useSyncExternalStore(listen, read)
    R.useLayoutEffect(() => {
      log.push('layout ' + name)
      return () => log.push('detach ' + name)
    }, [name])
    R.useEffect(() => {
      log.push('passive ' + name)
      return () => log.push('cleanup ' + name)
    }, [name])
    return String(value)
  }
  for (const name of ['a', 'b']) await R.act(() => root.render(h(Watch, { name })))
  let firstEvent
  function Listener({ label }) {
    const handler = R.useEffectEvent(function () { return [this === undefined, label] })
    firstEvent ??= handler
    try { handler() } catch (error) { log.push(error.message) }
    R.useLayoutEffect(() => { log.push(['event', firstEvent === handler, firstEvent()]) })
    return null
  }
  for (const label of ['before', 'after']) await R.act(() => root.render(h(Listener, { label })))
  let dispatch, stale
  function Bailout() {
    const [n, setN] = R.useState(0)
    dispatch = setN
    stale ??= () => setN(n + 1)
    log.push('state render ' + n)
    R.useLayoutEffect(() => { log.push('state commit ' + n) })
    return String(n)
  }
  await R.act(() => root.render(h(Bailout)))
  await R.act(() => dispatch(n => n))
  await R.act(() => { dispatch(n => n + 1); dispatch(n => n + 1) })
  await R.act(() => stale())
  log.push('closure ' + box.textContent)
  await R.act(() => root.unmount())
  box.innerHTML = '<b>server</b>'
  const before = box.firstChild
  function ClientStore() {
    return h('b', null, R.useSyncExternalStore(subscribe, () => 'client'))
  }
  let storeRoot
  await R.act(() => {
    storeRoot = client.hydrateRoot(box, h(ClientStore), {
      onRecoverableError(error) { log.push(['missing server snapshot', error.cause?.message]) },
    })
  })
  log.push('client store ' + (before !== box.firstChild) + ' ' + box.textContent)
  await R.act(() => storeRoot.unmount())
  // The root must discard the first render, including its effect queue,
  // when a child mismatches after an earlier host has been claimed.
  for (const markup of ['<section><b>ssr</b></section>', '<section><i>client</i></section>',
    '<section><b>client</b><em>extra</em></section>', '<section><b>client</b></section><aside>extra</aside>']) {
    box.innerHTML = markup
    const server = box.firstChild
    function Hydrated() {
      R.useLayoutEffect(() => { log.push('hydrate commit') }, [])
      // Count renders with an active hooks dispatcher. React also probes
      // the function without a dispatcher when formatting an error stack.
      log.push('hydrate render')
      return h('section', null, h('b', null, 'client'))
    }
    let hydrated
    await R.act(() => {
      hydrated = client.hydrateRoot(box, h(Hydrated), {
        onRecoverableError(error) { log.push('recover ' + error.message.includes('Hydration failed')) },
      })
    })
    log.push('replaced ' + (server !== box.firstChild) + ' ' + box.innerHTML)
    await R.act(() => hydrated.unmount())
  }
  return log
}
try {
  const reference = await run(await import('react'), await import('react-dom/client'), await import('react-dom'))
  const actual = await run(await import('rebitjs'), await import('rebitjs/client'), await import('rebitjs/dom'))
  assert.deepEqual(actual, reference)
  console.log('Reconciliation, effects, subscriptions, transition rebasing and cancellation matched React')
} finally { window.close() }
