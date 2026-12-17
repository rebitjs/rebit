import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { launch } from '../scripts/chrome.mjs'
import { workloads } from '../scripts/workloads.mjs'

const dir = resolve(process.argv[2] ?? 'results')
const { environment, results } = JSON.parse(await readFile(dir+'/raw.json', 'utf8'))
const { rounds } = environment
const { counts } = JSON.parse(await readFile(dir+'/host-calls.json', 'utf8'))
assert.ok(counts['compiled-react'].one.total < counts.rebit.one.total)
assert.equal(counts['compiled-react'].one.imports.renderComponent, 2)
assert.equal(Object.keys(results).length, 8)
const wasm = ['rebit','compiled-react','rebit-signals','compiled-signals'].map(id =>
  results[id].assets.find(a => a.name.endsWith('.wasm')).sha256)
assert.equal(new Set(wasm).size, 1, 'Rebit controls must use the same binary')
for (const { samples, assets, startup, memory } of Object.values(results)) {
  assert.equal(samples.length, rounds)
  assert.equal(startup.length, rounds)
  assert.ok(startup.every(v => v > 0))
  assert.ok(assets.every(a => a.bytes > 0 && a.gzip > 0))
  assert.ok(memory.mounted.nodes > memory.empty.nodes)
  // Allow the small set of lazily created template prototypes and browser
  // bookkeeping. A cleared 1k-row table must release its detached subtrees.
  assert.ok(memory.cleared.nodes - memory.empty.nodes < 100,
    'DOM nodes remain reachable after clearing the table and forcing GC')
  for (const sample of samples) {
    for (const id of Object.keys(workloads)) {
      const { ms, script, gc } = sample[id]
      assert.ok(ms > 0 && script >= 0 && script <= ms)
      assert.ok(gc >= 0 && gc <= ms)
    }
  }
}
const browser = await launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e))
  await page.goto(pathToFileURL(dir+'/index.html').href)
  assert.equal(await page.locator('#matrix tbody tr').count(), Object.keys(workloads).length)
  assert.equal(await page.locator('#chart .bar').count(), 8)
  assert.equal(await page.locator('#footprint tbody tr').count(), 8)
  assert.equal(await page.locator('#host tbody tr').count(), 4)
  assert.equal(await page.locator('#reference').inputValue(), 'react')
  await page.selectOption('#reference', 'solid')
  assert.equal(await page.locator('.solid .ratio').textContent(), '1.00×')
  await page.getByText('Scripting', { exact: true }).click()
  await page.getByText('p95', { exact: true }).click()
  await page.selectOption('#job', 'one')
  const expected = results.rebit.samples.map(s => s.one.script).sort((a,b) => a-b)[Math.ceil(.95 * rounds)-1]
  assert.equal(await page.locator('.rebit .num').textContent(), expected.toFixed(expected < 1 ? 3 : 2) + ' ms')
  const compiled = results['compiled-react'].samples.map(s => s.one.script).sort((a,b) => a-b)[Math.ceil(.95 * rounds)-1]
  assert.equal(await page.locator('#impact p').first().textContent(),
    expected.toFixed(expected < 1 ? 3 : 2) + ' ms standard → ' + compiled.toFixed(compiled < 1 ? 3 : 2) + ' ms compiled')
  await page.getByRole('button', { name: workloads.many }).click()
  assert.equal(await page.locator('#job').inputValue(), 'many')
  await page.goto(pathToFileURL(dir+'/index.html').href + '?job=one&reference=solid&metric=script')
  assert.equal(await page.locator('#job').inputValue(), 'one')
  assert.equal(await page.locator('#metric [aria-pressed=true]').textContent(), 'Scripting')
  assert.equal(await page.locator('#reference').inputValue(), 'solid')
  const median = id => {
    const values = results[id].samples.map(s => s.one.script).sort((a,b) => a-b)
    return (values[Math.floor((rounds-1)/2)] + values[Math.floor(rounds/2)])/2
  }
  assert.equal(await page.locator('.compiled-react .ratio').textContent(),
    (median('solid') / median('compiled-react')).toFixed(2) + '×')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('Raw measurements and standalone dashboard passed')
} finally {
  await browser.close()
}
