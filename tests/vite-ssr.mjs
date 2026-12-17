import { build, createServer } from 'vite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import assert from 'node:assert/strict'
import rebit from 'rebitjs/compiler'
import { launch } from './engine.mjs'
import { serve } from '../scripts/server.mjs'

const html = {}
const clients = {}
const streams = {}
const browser = await launch()
let handleStream
const server = await serve({ onRequest(req, res) {
  if (!handleStream || req.url !== '/stream') return false
  handleStream(res)
  return true
} })
const fixture = '<!doctype html><main></main>'
const entry = resolve('tests/ssr-entry.jsx')
async function check(url, markup) {
  const page = await browser.newPage()
  const errors = []
  const failed = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.stack) })
  page.on('requestfailed', request => failed.push([request.url(), request.failure()?.errorText]))
  try {
    page.setDefaultTimeout(20000)
    await page.goto(url)
    await page.waitForFunction(() => window.hydrate !== undefined)
    for (let i = 0; i < 3; i++) {
      await page.evaluate(source => {
        document.querySelector('main').innerHTML = source
        window.hydrate()
      }, markup)
      await page.waitForFunction(() => window.errors.length || window.hydrated)
      assert.deepEqual(await page.evaluate(() => window.state()), [true, true, 'edited', 1, 3])
      await page.click('button')
      await page.waitForFunction(() => document.querySelector('button').textContent === 'count 1')
      await page.evaluate(() => window.dispose())
      assert.equal(await page.locator('main').innerHTML(), '')
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(url, errors, failed)
    throw error
  } finally { await page.close() }
}
async function progressive(source, mode) {
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let reveal
  handleStream = res => {
    const body = new PassThrough()
    let shell = ''
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    // Give WebKit enough bytes to parse the initial response while the
    // suspended request is still open, even with this tiny test shell.
    res.write('<!doctype html><body>' + ' '.repeat(2048) + '<main>')
    body.on('data', chunk => {
      if (shell === null) res.write(chunk)
      else {
        shell += chunk
        if (!shell.includes('</section>')) return
        res.write(shell)
        shell = null
        // Fetch the client while the parser is still waiting for the
        // server boundary. Its retry callback must handle either protocol.
        res.write('</main><script>import(' + JSON.stringify(clients[mode]) + ')</script>' + ' '.repeat(2048))
      }
    })
    body.on('end', () => res.end('</body>'))
    reveal = streams[source](body, e => { errors.push(e.message) })
  }
  try {
    await page.goto(server.base + '/stream', { waitUntil: 'commit' })
    await page.waitForFunction(() => window.dispose && document.querySelector('main i'), null, { polling: 20 })
    // WebKit can defer animation frames until load. Trigger the native DOM
    // click without waiting for Playwright's layout stability frames.
    await page.evaluate(() => document.querySelector('#shell').click())
    await page.waitForFunction(() => document.querySelector('#shell').textContent === 'shell1', null, { polling: 20 })
    reveal()
    await page.waitForFunction(() => document.querySelector('main #revealed') && !document.querySelector('main i'))
    await page.click('#revealed')
    await page.waitForFunction(() => document.querySelector('#revealed').textContent === 'revealed1')
    assert.deepEqual(await page.evaluate(() => [
      window.shell === document.querySelector('#shell'),
      window.firstButton === document.querySelector('#revealed'),
      document.querySelector('main section').textContent, ...window.errors,
    ]), [true, true, 'shell1revealed1'])
    await page.evaluate(() => window.dispose())
    assert.deepEqual(errors, [])
    console.log(source, 'stream hydrated with', mode)
  } catch (error) {
    reveal?.()
    console.error(source, mode, errors, await page.evaluate(() => [window.errors, document.querySelector('main')?.innerHTML]))
    throw error
  } finally {
    reveal?.()
    handleStream = undefined
    await page.close()
  }
}
try {
  for (const mode of ['react', 'rebit']) {
    const outDir = resolve('.bench/ssr', mode)
    const options = () => ({ configFile: false, logLevel: 'error', base: './',
      plugins: mode === 'react' ? [] : [rebit()], oxc: { jsx: { runtime: 'automatic' } } })
    const ssr = await build({ ...options(), build: { ssr: entry, outDir: outDir + '/server' } })
    const file = ssr.output.find(c => c.isEntry).fileName
    const app = await import(pathToFileURL(outDir + '/server/' + file))
    streams[mode] = app.stream
    html[mode] = app.render()
    console.log(mode, html[mode])
    const bundle = await build({ ...options(), build: { outDir: outDir + '/client', target: 'esnext',
      rolldownOptions: { input: resolve('tests/hydrate-entry.jsx') } } })
    if (mode === 'rebit') {
      const code = bundle.output.filter(c => c.type === 'chunk').map(c => c.code).join('\n')
      assert.doesNotMatch(code, /Invalid DOM property|A tree hydrated but|Unsafe legacy lifecycles|was not wrapped in act|React has detected a change in the order of Hooks|This will cause a hydration error|nested-update|Profiler must specify/)
    }
    const script = bundle.output.find(c => c.isEntry).fileName
    clients[mode] = '/ssr/' + mode + '/client/' + script
    await writeFile(outDir + '/client/index.html', fixture + '<script type="module" src="./' + script + '"></script>')
  }
  assert.equal(html.rebit, html.react)
  for (const mode in html)
    for (const source in html) {
      await check(server.base + '/ssr/' + mode + '/client/', html[source])
      await progressive(source, mode)
    }
  // Create the entry before starting the watcher. An HTML file change after
  // listen() can trigger a full reload in the middle of the first hydration.
  await writeFile('.bench/ssr/dev.html', fixture + '<script type="module" src="/tests/hydrate-entry.jsx"></script>')
  const dev = await createServer({ configFile: false, logLevel: 'error', plugins: [rebit()],
    optimizeDeps: { entries: ['tests/hydrate-entry.jsx'] },
    server: { host: '127.0.0.1', port: 0 } })
  try {
    await dev.listen()
    const mod = await dev.ssrLoadModule('/tests/ssr-entry.jsx')
    assert.equal(mod.render(), html.react)
    await dev.transformRequest('/tests/hydrate-entry.jsx')
    await dev.waitForRequestsIdle()
    await check(dev.resolvedUrls.local[0] + '.bench/ssr/dev.html', html.react)
  } finally { await dev.close() }
  console.log('Vite SSR, development and cross-renderer hydration passed')
} finally { await browser.close(); server.close() }
