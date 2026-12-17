import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import { transformAsync } from '@babel/core'
import rebit from 'rebitjs/compiler'
import * as R from 'rebitjs'
import * as S from 'rebitjs/server'
import { browser as browserOnly } from 'rebitjs/dom'
import { PassThrough } from 'node:stream'
import { text as readText } from 'node:stream/consumers'
import * as React from 'react'
import * as ReactServer from 'react-dom/server'
import { launch } from './engine.mjs'
import { serve } from '../scripts/server.mjs'

function specimen(api) {
  const h = api.createElement
  const C = api.createContext('default')
  function Child() {
    const [n] = api.useState(() => 3)
    const title = api.useContext(C)
    const ref = api.useRef('ok')
    api.useEffect(() => {
      throw Error('Effects cannot run on the server')
    }, [])
    return h(
      'div',
      { style: { lineHeight: 2, width: 4 }, title, className: ref.current },
      'one',
      n,
      h('input', { defaultChecked: true, defaultValue: 'hi' }),
      h('svg', { viewBox: '0 0 4 4' }, h('path', { strokeWidth: 1 })),
      h('select', { defaultValue: 'b' }, h('option', { value: 'b' }, 'B'))
    )
  }
  return h(C.Provider, { value: '<b>&"\'' }, h(Child))
}
for (const method of ['renderToString', 'renderToStaticMarkup'])
  assert.equal(S[method](specimen(R)), ReactServer[method](specimen(React)))
function ids(api) {
  const h = api.createElement
  function Field({ children }) {
    return h('label', { id: api.useId(), htmlFor: api.useId() }, children)
  }
  const repeated = h(Field)
  return h(Field, null, repeated, null, h('div', null, repeated, repeated))
}
const idOptions = { identifierPrefix: 'profile-' }
assert.equal(S.renderToString(ids(R), idOptions), ReactServer.renderToString(ids(React), idOptions))
for (const tag of ['pre', 'listing', 'textarea']) {
  const props = tag === 'textarea' ? { defaultValue: '\nline' } : { children: '\nline' }
  assert.equal(
    S.renderToString(R.createElement(tag, props)),
    ReactServer.renderToString(React.createElement(tag, props))
  )
}
const Lazy = R.lazy(async () => ({ default: () => R.createElement('b', null, 'stream') }))
const stream = await S.renderToReadableStream(R.createElement(R.Suspense, null, R.createElement(Lazy)))
assert.equal(
  await new Response(stream).text(),
  ReactServer.renderToString(
    React.createElement(React.Suspense, null, React.createElement('b', null, 'stream'))
  )
)
function documentTree(api) {
  const h = api.createElement
  return h('html', { lang: 'en' }, h('body', null, 'text'))
}
assert.equal(S.renderToString(documentTree(R)), ReactServer.renderToString(documentTree(React)))
assert.equal(
  await new Response(await S.renderToReadableStream(documentTree(R))).text(),
  await new Response(await ReactServer.renderToReadableStream(documentTree(React))).text()
)
let requests = 0
const cached = R.cache(async key => {
  requests++
  return key
})
function Resource() {
  return R.use(cached('result'))
}
for (const expected of [2, 4]) {
  const html = await S.renderToReadableStream(R.createElement(Resource))
  assert.equal(await new Response(html).text(), 'result')
  assert.equal(requests, expected)
}
const target = new PassThrough()
S.renderToPipeableStream(R.createElement(async () => R.createElement('i', null, 'async'))).pipe(target)
assert.equal(await readText(target), '<i>async</i>')
const controller = new AbortController()
const never = new Promise(() => {})
const aborted = S.renderToReadableStream(
  R.createElement(() => R.use(never)),
  { signal: controller.signal }
)
controller.abort(new Error('cancel render'))
await assert.rejects(aborted, /cancel render/)
const failures = []
const browserResource = browserOnly(() => 'browser dependency')
assert.equal(
  S.renderToString(
    R.createElement(
      R.Suspense,
      { fallback: 'server' },
      R.createElement(() => {
        R.use(browserResource)
        return 'client'
      })
    ),
    { onBrowserBailout: error => failures.push(error.cause) }
  ),
  '<!--$!--><template data-dgst=""></template>server<!--/$-->'
)
assert.deepEqual(failures, ['browser dependency'])
function children(api) {
  const element = api.createElement('i', { key: 'a:b', id: 1 })
  const copy = api.cloneElement(element, { id: 2 })
  const items = [copy, [null, 'x', false, api.createElement('span')]]
  return [
    api.isValidElement(copy),
    copy.props.id,
    element.props.id,
    api.Children.count(items),
    api.Children.toArray(items).map(v => v.key ?? v),
  ]
}
assert.deepEqual(children(R), children(React))
console.log('Server markup, streaming and Children checks passed')

const reactCompiler = {
  name: 'test:react-compiler',
  enforce: 'pre',
  async transform(source, id) {
    if (id !== resolve('tests/compat-app.tsx')) return
    const result = await transformAsync(source, {
      filename: id,
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ['jsx', 'typescript'] },
      plugins: [['babel-plugin-react-compiler', { target: '19' }]],
    })
    assert.match(result.code, /react\/compiler-runtime/)
    return result.code
  },
}

const browser = await launch(),
  server = await serve()
try {
  let reference, domReference
  for (const mode of ['react', 'native', 'compiled', 'react-compiler']) {
    const outDir = resolve('.bench/compat-app', mode)
    const bundle = await build({
      configFile: false,
      logLevel: 'error',
      base: './',
      plugins:
        mode === 'react'
          ? []
          : [mode === 'react-compiler' && reactCompiler, rebit({ templates: mode === 'compiled' })],
      oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
      build: {
        outDir,
        target: 'esnext',
        assetsInlineLimit: 0,
        rolldownOptions: { input: resolve('tests/compat-app.tsx') },
      },
    })
    const chunks = bundle.output.filter(c => c.type === 'chunk')
    const modules = chunks.flatMap(c => Object.keys(c.modules))
    assert.equal(
      modules.some(m => /node_modules\/(react|react-dom)\//.test(m)),
      mode === 'react'
    )
    if (mode === 'react-compiler') assert.ok(modules.some(m => m.endsWith('/dist/compiler-runtime.js')))
    assert.equal(
      bundle.output.some(c => c.fileName.endsWith('.wasm')),
      mode !== 'react'
    )
    const script = chunks.find(c => c.isEntry).fileName
    await writeFile(
      outDir + '/index.html',
      '<main id="app"></main><aside id="popup"></aside><script type="module" src="./' + script + '"></script>'
    )
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    await page.goto(server.base + '/compat-app/' + mode + '/')
    await page.waitForFunction(() => window.example)
    const action = name => page.evaluate(key => window.example[key](), name)
    const text = async (selector, value) =>
      page.waitForFunction(
        ([selector, value]) => document.querySelector(selector)?.textContent === value,
        [selector, value]
      )
    const steps = []
    try {
      assert.deepEqual(await action('ranges'), [0, 'cba', 3, true, true, 'a', ['c'], true, 0])
      const dom = await action('browserDOM')
      if (mode === 'react') {
        assert.equal(dom.property && dom.cleaned && !dom.uncancelled, true)
        assert.deepEqual(dom.selection, [true, 1, 4])
        assert.deepEqual(dom.after, ['seed', true, false])
        assert.deepEqual(dom.head, ['Compatibility', 'head'])
        domReference = dom
      } else assert.deepEqual(dom, domReference)
      assert.deepEqual(await action('portalEvents'), ['capture', 'target', 'bubble'])
      assert.deepEqual(await action('hydrateBoundary'), ['clientafter', true, 0, ''])
      assert.deepEqual(await action('hydrateDocument'), [true, true, true, 0])
      await action('mount')
      await text('#inc', '0')
      await page.click('#inc')
      await text('#inc', '4')
      await page.click('#imperative')
      await text('#inc', '8')
      await page.click('#mode')
      await action('external')
      await text('#app i', 'night-next')
      await text('#popup', 'night')
      await page.dblclick('#class')
      await text('#class', 'click1')
      await page.fill('#input', 'xyz')
      await text('output', 'XYZ')
      steps.push(
        await page.evaluate(() => [
          document.querySelector('#input').value,
          document.querySelector('select').value,
          document.querySelector('path').namespaceURI,
          document.querySelector('path').getAttribute('stroke-width'),
          document.querySelector('strong').innerHTML,
        ])
      )
      steps.push(await action('unmount'), await action('events'))
      const original = await page.evaluateHandle(() => window.example.hydrate())
      await page.click('#app button')
      await text('#app button', 'Total 1')
      assert.ok(
        await original.evaluate(
          button => button.isConnected && button.id === document.querySelector('label').htmlFor
        )
      )
      await action('boundary')
      await text('#app', 'caught')
      await action('suspense')
      await text('#app', 'loading')
      await action('release')
      await text('#app', 'ready')
      await action('siblings')
      await text('#app em', 'waiting')
      await action('first')
      await page.waitForFunction(() => document.querySelector('#app em')?.checkVisibility())
      await action('second')
      await text('#app', 'firstsecond')
      await action('rejectedAction')
      await page.click('form button')
      await text('#app', 'action failed')
      await action('form')
      await page.click('form button')
      await text('form b', 'saving')
      await action('submit')
      await text('form b', 'idle')
      await text('form output', 'test')
      await action('actions')
      for (const [edit, total] of [
        ['one', 'one'],
        ['two', 'onetwo'],
      ]) {
        await page.fill('form input', edit)
        await page.click('form button')
        await text('form b', 'saving')
        await text('form i', 'pending')
        await text('form output', edit + '...')
        assert.equal(await page.inputValue('form input'), edit)
        await action('submit')
        await text('form output', total)
        await text('form b', 'idle')
        assert.equal(await page.inputValue('form input'), 'input')
      }
      await action('unmount')
      assert.deepEqual(errors, [])
      if (!reference) reference = steps
      else assert.deepEqual(steps, reference)
      console.log(mode + ' passed the shared React app')
    } catch (error) {
      console.error(mode, errors, await page.locator('body').innerHTML())
      throw error
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
  server.close()
}
