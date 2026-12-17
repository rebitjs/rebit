import { testExample } from './example.mjs'
import { testDemo } from './demo.mjs'
import rebit from 'rebitjs/compiler'
import { createServer } from 'vite'
import { launch } from '../scripts/chrome.mjs'
import assert from 'node:assert/strict'

const browser = await launch()
async function run(compiled, delegateClicks = false) {
  const server = await createServer({
    // Test the existing dist/ (including build:opt) without rebuilding the site.
    configFile: false,
    plugins: [rebit({ templates: compiled, delegateClicks })],
    optimizeDeps: { noDiscovery: true },
    server: { host: '127.0.0.1', port: 0, watch: null },
  })
  await server.listen()
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => { console.error(e); errors.push(e) })
    page.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
    await page.addInitScript(() => {
      const clone = Node.prototype.cloneNode
      window.templateClones = 0
      Node.prototype.cloneNode = function(deep) {
        if (deep && this.nodeName === 'SECTION' && this.className === 'fixed') window.templateClones++
        return clone.call(this, deep)
      }
    })
    await page.goto(server.resolvedUrls.local[0] + 'tests/')
    await page.waitForFunction(() => 'result' in window, undefined, {timeout: 10000})
    const checks = await page.evaluate(() => window.result)
    assert.ok(checks?.length && !errors.length, 'Browser suite failed to load')
    assert.deepEqual(await page.evaluate(() => [window.itemReads, window.tileReads]),
      compiled ? [1, 2] : [2, 3], 'Only compiled components skip reads for unchanged props')
    assert.equal(await page.evaluate(() => window.templateClones), compiled ? 1 : 0,
      'The stable section must only clone on its initial compiled mount')
    console.log((delegateClicks ? 'Delegated' : compiled ? 'Compiled' : 'Standard') + ' Chrome ' + browser.version() + ' passed ' + checks.length + ' checks')
    await testDemo(page, server.resolvedUrls.local[0])
    await testExample(page, server.resolvedUrls.local[0])
    assert.equal(errors.length, 0)
    await page.close()
  } finally { await server.close() }
}
try {
  // The fast benchmark uses compiled templates with delegated clicks.
  if (!process.argv.includes('--smoke')) {
    await run(false)
    await run(true)
  }
  await run(true, true)
} finally { await browser.close() }
