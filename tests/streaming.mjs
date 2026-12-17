import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { createElement as h, createContext, Suspense, use, useId } from 'rebitjs'
import { preload } from 'rebitjs/dom'
import { renderToPipeableStream, renderToReadableStream, renderToString, resume } from 'rebitjs/server'
import { prerender } from 'rebitjs/static'
import { launch } from '../scripts/chrome.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
const Context = createContext('missing')
function Read({ gate }) {
  const value = use(gate)
  const name = use(Context)
  preload('/' + name + '.woff2', { as: 'font' })
  return h('b', { id: useId() }, name + ':' + value)
}
function tree(prefix, ...gates) {
  return h(
    Context,
    { value: prefix },
    h(
      'main',
      null,
      ...gates.map((gate, index) => h(Suspense, { fallback: 'pending ' + index }, h(Read, { gate })))
    )
  )
}
const decoder = new TextDecoder()
async function read(reader) {
  const { value, done } = await reader.read()
  assert.equal(done, false)
  return decoder.decode(value)
}

// Deep wrappers cross multiple renderer stack resets, keeping context
// and the enclosing Suspense boundary through retries.
function Wrapper({ depth, child }) {
  return depth ? h(Wrapper, { depth: depth - 1, child }) : child
}
const deep = child => h(Context, { value: 'deep' }, h(Wrapper, { depth: 10000, child }))
assert.equal(renderToString(deep(h('b', null, 'ok'))), '<b>ok</b>')
let tags = 'value'
for (let i = 0; i < 3200; i++) tags = h('div', null, tags)
assert.equal(renderToString(tags), '<div>'.repeat(3200) + 'value' + '</div>'.repeat(3200))
const nested = Promise.withResolvers()
const wrapped = await renderToReadableStream(
  h('main', null, h(Suspense, { fallback: 'loading' }, deep(h(Read, { gate: nested.promise }))))
)
const chunks = wrapped.getReader()
assert.match(await read(chunks), /loading/)
nested.resolve('ready')
assert.match(await read(chunks), /deep:ready/)
assert.equal((await chunks.read()).done, true)
const rangeError = new RangeError('component error')
let attempts = 0
function Throws() {
  attempts++
  throw rangeError
}
await assert.rejects(renderToReadableStream(deep(h(Throws))), error => error === rangeError)
assert.equal(attempts, 1)

// Overlapping requests must keep both owner context and head hints local.
const one = Promise.withResolvers(),
  two = Promise.withResolvers(),
  other = Promise.withResolvers()
const stream = await renderToReadableStream(tree('first', one.promise, two.promise), {
  nonce: '123',
  identifierPrefix: 'first-',
})
const second = await renderToReadableStream(tree('second', other.promise))
const reader = stream.getReader()
const shell = await read(reader)
assert.match(shell, /pending 0/)
assert.match(shell, /pending 1/)
assert.match(shell, /<script nonce="123">/)
let completed = false
stream.allReady.then(() => {
  completed = true
})
two.resolve('B')
const earlier = await read(reader)
assert.match(earlier, /<b id="_first-R_2_">first:B<\/b>/)
assert.match(earlier, /href="\/first.woff2"/)
assert.equal(completed, false)
other.resolve('C')
const isolated = await text(second)
assert.match(isolated, /second:C/)
assert.doesNotMatch(isolated, /first[:.\-]/)
one.resolve('A')
const later = await read(reader)
assert.match(later, /first:A/)
assert.doesNotMatch(later, /first.woff2/)
assert.equal((await reader.read()).done, true)
await stream.allReady

// A false write return must stall output until drain, including end().
const gate = Promise.withResolvers()
const sink = new EventEmitter()
const output = []
sink.write = chunk => {
  output.push(chunk)
  return output.length !== 1
}
sink.end = () => output.push('end')
const controls = renderToPipeableStream(tree('node', gate.promise))
assert.equal(controls.pipe(sink), sink)
await tick()
assert.equal(output.length, 1)
gate.resolve('done')
await tick()
assert.equal(output.length, 1)
sink.emit('drain')
assert.match(output[1], /node:done/)
assert.equal(output.at(-1), 'end')
assert.equal(sink.listenerCount('close'), 0)
assert.throws(() => controls.pipe(sink), /one writable/)

const controller = new AbortController()
const reason = Error('cancel request')
const errors = []
const stopped = await renderToReadableStream(tree('abort', new Promise(() => {})), {
  signal: controller.signal,
  onError(error) {
    errors.push(error)
    return '</script><b>unsafe</b>'
  },
})
controller.abort(reason)
const cancelled = await text(stopped)
assert.deepEqual(errors, [reason])
assert.doesNotMatch(cancelled, /<b>unsafe/)
assert.match(cancelled, /unsafe/)

const pause = new AbortController()
const task = prerender(tree('later', new Promise(() => {})), { signal: pause.signal, identifierPrefix: 'x-' })
pause.abort(reason)
const { prelude, postponed } = await task
assert.match(await text(prelude), /pending 0/)
const patch = await text(
  await resume(tree('later', Promise.resolve('ready')), JSON.parse(JSON.stringify(postponed)))
)
assert.match(patch, /later:ready/)
assert.match(patch, /x-B:0/)
assert.doesNotMatch(patch, /<main>/)

// Real streaming HTML parser, CSP and stylesheet loading. The client attaches
// before the second chunk and must retain the existing sibling while it waits.
const data = Promise.withResolvers(),
  style = Promise.withResolvers(),
  requested = Promise.withResolvers()
function Section() {
  use(data.promise)
  return h(
    'section',
    null,
    h('link', { rel: 'stylesheet', href: '/late.css', precedence: 'content' }),
    h('button', null, 'ready')
  )
}
const app = h(
  'html',
  null,
  h('head', null, h('title', null, 'Streaming')),
  h(
    'body',
    null,
    h('main', null, h('span', null, 'stable'), h(Suspense, { fallback: 'loading' }, h(Section)))
  )
)
const client = `
  import {createElement as h, Suspense} from '/index.js'
  import {hydrateRoot} from '/client.js'
  const stable=document.querySelector('span')
  window.issues=[]
  const button=h('button',{onClick(){window.clicked=true}},'ready')
  const section=h('section',null,h('link',{rel:'stylesheet',href:'/late.css',precedence:'content'}),button)
  const root=hydrateRoot(document,
    h('html',null,h('head',null,h('title',null,'Streaming')),h('body',null,h('main',null,h('span',null,'stable'),h(Suspense,{fallback:'loading'},section)))),
    {onRecoverableError:e=>window.issues.push(e.message)})
  window.same=()=>document.querySelector('span')===stable
  window.root=root
`
const server = createServer(async (req, res) => {
  if (req.url === '/') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "script-src 'self' 'nonce-rebit' 'wasm-unsafe-eval'",
    })
    renderToPipeableStream(app, { nonce: 'rebit', bootstrapScriptContent: "import('/app.js')" }).pipe(res)
  } else if (req.url === '/form') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "script-src 'self' 'nonce-rebit' 'wasm-unsafe-eval'",
    })
    const form = h(
      'form',
      { action() {} },
      h('input', { name: 'title' }),
      h('button', { name: 'submitter', value: 'save' }, 'Save'),
      h('button', { formAction() {} }, 'Publish')
    )
    renderToPipeableStream(h('main', null, form), { nonce: 'rebit' }).pipe(res)
  } else if (req.url === '/late.css') {
    requested.resolve()
    await style.promise
    res.writeHead(200, { 'content-type': 'text/css' }).end('section {color: rgb(1, 2, 3)}')
  } else if (req.url === '/app.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }).end(client)
  } else if (/^\/[a-z-]+\.js$|^\/core\.wasm$/.test(req.url)) {
    const file = await readFile(new URL('../dist' + req.url, import.meta.url)).catch(() => null)
    if (!file) return res.writeHead(404).end()
    res
      .writeHead(200, { 'content-type': req.url.endsWith('.js') ? 'text/javascript' : 'application/wasm' })
      .end(file)
  } else res.writeHead(404).end()
})
const browser = await launch()
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const page = await browser.newPage()
  const failures = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', error => failures.push(error.message))
  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.root)
  assert.equal(await page.textContent('main'), 'stableloading')
  data.resolve()
  await page.waitForSelector('head link[rel=stylesheet]', { state: 'attached' })
  await requested.promise
  assert.equal(await page.textContent('main'), 'stableloading')
  style.resolve()
  await page.click('button')
  await page.waitForFunction(() => window.clicked)
  assert.deepEqual(
    await page.evaluate(() => [
      window.same(),
      window.issues,
      getComputedStyle(document.querySelector('section')).color,
    ]),
    [true, [], 'rgb(1, 2, 3)']
  )
  assert.deepEqual(failures, [])
  await page.evaluate(() => window.root.unmount())
  assert.equal(await page.locator('main').count(), 0)

  // Submit twice before any client module has loaded. The CSP permits only
  // the nonced capture script. Each action needs its original data snapshot.
  await page.goto('http://127.0.0.1:' + server.address().port + '/form')
  await page.fill('input', 'draft')
  await page.getByText('Save').click()
  await page.fill('input', 'final')
  await page.getByText('Publish').click()
  await page.fill('input', 'unsubmitted')
  await page.evaluate(async () => {
    const { createElement: h } = await import('/index.js')
    const { hydrateRoot } = await import('/client.js')
    window.sent = []
    const send = name => data => window.sent.push([name, Object.fromEntries(data)])
    const form = h(
      'form',
      { action: send('save') },
      h('input', { name: 'title' }),
      h('button', { name: 'submitter', value: 'save' }, 'Save'),
      h('button', { formAction: send('publish') }, 'Publish')
    )
    window.root = hydrateRoot(document.querySelector('main'), form, {
      onRecoverableError(error) {
        throw error
      },
    })
  })
  await page.fill('input', 'hydrated')
  await page.getByText('Save').click()
  assert.deepEqual(await page.evaluate(() => window.sent), [
    ['save', { title: 'draft', submitter: 'save' }],
    ['publish', { title: 'final' }],
    ['save', { title: 'hydrated', submitter: 'save' }],
  ])
  await page.evaluate(() => window.root.unmount())
  assert.deepEqual(failures, [])
} finally {
  data.resolve()
  style.resolve()
  server.close()
  await browser.close()
}
console.log('Streaming, cancellation, resume, backpressure and browser hydration passed')
