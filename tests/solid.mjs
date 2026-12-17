import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from '../scripts/chrome.mjs'
import { workloads } from '../scripts/workloads.mjs'

const browser = await launch()
try {
  for (const fast of [false, true]) {
    const dir = resolve(fast ? 'results/solid/fast' : 'results/solid')
    const { environment, results } = JSON.parse(await readFile(dir+'/raw.json', 'utf8'))
    assert.equal(environment.fast, fast)
    const { rounds } = environment
    assert.deepEqual(Object.keys(results), ['rebit','solid'])
    assert.ok(results.rebit.assets.some(a => a.name.endsWith('.wasm')))
    assert.ok(results.solid.assets.every(a => !a.name.endsWith('.wasm')))
    for (const { samples, assets } of Object.values(results)) {
      assert.equal(samples.length, rounds)
      assert.ok(assets.every(a => a.bytes > 0 && a.sha256.length === 64))
      for (const sample of samples) {
        assert.deepEqual(Object.keys(sample), Object.keys(workloads))
        for (const item of Object.values(sample)) {
          assert.ok(item.script >= 0)
          if (fast) assert.equal(item.ms, undefined)
          else assert.ok(item.ms > 0 && item.ms >= item.script && item.gc >= 0 && item.ms >= item.gc)
        }
      }
    }
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e))
    await page.goto(pathToFileURL(dir+'/index.html').href)
    assert.equal(await page.locator('#switch').isHidden(), fast)
    assert.equal(await page.locator('tbody tr').count(), Object.keys(workloads).length)
    const metrics = fast ? ['script'] : ['ms','script']
    if (!fast && results.rebit.samples[0].create.layout !== undefined) metrics.push('layout','draw')
    for (const key of metrics) {
      if (!fast) await page.locator('button[value="'+key+'"]').click()
      let ahead = 0, wins = 0
      for (const id of Object.keys(workloads)) {
        const [a,b] = [results.rebit, results.solid].map(r => r.samples.map(s => s[id][key]))
        for (const build of [results.rebit, results.solid])
          for (const s of build.samples) assert.ok(s[id][key] >= 0 && (fast || s[id][key] <= s[id].ms))
        const count = a.filter((v,i) => v < b[i]).length
        const numbers = [a,b].map(values => {
          values.sort((x,y) => x-y)
          return (values[Math.floor((rounds-1)/2)] + values[Math.floor(rounds/2)])/2
        })
        const cells = await page.locator('#'+id+' td').allTextContents()
        assert.deepEqual(cells.slice(1,3), numbers.map(v => v.toFixed(v < 1 ? 3 : 2)))
        assert.equal(cells.at(-1), count+'/'+rounds)
        if (numbers[0] < numbers[1]) ahead++
        wins += count
      }
      const n = Object.keys(workloads).length
      assert.equal(await page.locator('#ahead').textContent(), ahead+' / '+n)
      assert.equal(await page.locator('#wins').textContent(), wins+' / '+(rounds*n))
    }
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Both SolidJS comparisons match the raw samples')
} finally { await browser.close() }
