import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { measure } from './trace.mjs'

// Separate from the normal workload, which always takes the first click
// after mounting the grid. Keep the same grid alive over all rounds here.
async function clickOne() {
  const cells = document.getElementById('cells').children
  const first = cells[0]
  const expected = Number(first.textContent) + 1
  const button = document.getElementById('one')
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  await frame()
  performance.mark('start-one')
  button.click()
  await frame()
  await frame()
  performance.mark('end-one')
  if (cells.length !== 10000 || cells[0] !== first || first.textContent !== String(expected))
    throw Error('Counter identity or update failed')
  for (let i = 1; i < cells.length; i++) {
    if (cells[i].textContent !== '0') throw Error('Unexpected change to counter ' + i)
  }
  performance.clearMarks()
}

const dir = process.argv[2] ?? 'results'
const { environment, results } = JSON.parse(await readFile(dir + '/raw.json', 'utf8'))
const { warmup, rounds, viewport } = environment
const ids = Object.keys(results)
const prefix = ids.length === 2 && results.solid ? 'solid-pair/' : ''
const browser = await launch()
const server = await serve()
const output = {
  scope: 'Repeated single counter clicks after one mount per build. Separate from the first-click workload in raw.json. Times in milliseconds.',
  chrome: browser.version(), date: new Date().toISOString(), warmup, rounds, viewport, results: {},
}
try {
  const tabs = {}
  for (const id of ids) {
    const { assets } = results[id]
    for (const asset of assets) {
      const file = await readFile('.bench/' + prefix + id + '/assets/' + asset.name)
      assert.equal(createHash('sha256').update(file).digest('hex'), asset.sha256, 'Bundle changed since timing run')
    }
    const page = await browser.newPage({ viewport })
    const session = await page.context().newCDPSession(page)
    await page.goto(server.base + '/' + prefix + id + '/')
    await page.click('#grid')
    await page.waitForFunction(() => document.getElementById('cells').children.length === 10000)
    tabs[id] = { page, session }
    output.results[id] = { assets, one: [] }
  }
  for (let round = 0; round < rounds + warmup; round++) {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(round + i) % ids.length]
      const { page, session } = tabs[id]
      await page.bringToFront()
      if (round < warmup) await page.evaluate(clickOne)
      else output.results[id].one.push((await measure(page, session, clickOne, ['one'])).one)
    }
  }
  for (const [id, { one }] of Object.entries(output.results)) {
    const median = key => {
      const sorted = one.map(row => row[key]).sort((a,b) => a-b)
      return (sorted[Math.floor((rounds-1)/2)] + sorted[Math.floor(rounds/2)]) / 2
    }
    console.log(id, 'script', median('script'), 'through paint', median('ms'), 'rounds with GC', one.filter(x => x.gc).length)
  }
  await writeFile(dir + '/counter-steady.json', JSON.stringify(output, null, 2) + '\n')
} finally {
  await browser.close()
  server.close()
}
