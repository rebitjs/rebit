// Investigate individual tasks after compat-benchmark.mjs. Reuse its exact
// builds and tracing method, with repeated interactions on each warmed tab.
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { launch } from './chrome.mjs'
import { rotation } from './rotation.mjs'
import { serve } from './server.mjs'
import { measure } from './trace.mjs'

const original = JSON.parse(await readFile('.bench/compat-perf.json'))
const ids = Object.keys(original.samples)
const repeats = 8
const tasks = ['create', 'replace', 'select', 'remove', 'one']
const jobs = tasks.flatMap(task => Array.from({ length: repeats }, (_, n) => task + n))
async function exercise(count) {
  const rows = document.querySelector('tbody').children
  const cells = document.querySelector('#cells').children
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const act = async (id, index, button = document.getElementById(id)) => {
    await frame()
    performance.mark('start-' + id + index)
    button.click()
    await frame()
    await frame()
    performance.mark('end-' + id + index)
  }
  for (let n = 0; n < count; n++) {
    await act('create', n)
    if (rows.length !== 1000 || rows[0].dataset.id !== '1') throw Error('Create failed')
    await act('replace', n)
    if (rows.length !== 1000 || rows[0].dataset.id !== '10001') throw Error('Replace failed')
    const row = rows[1]
    await act('select', n, row.querySelector('.label'))
    if (row !== rows[1] || row.className !== 'selected') throw Error('Select failed')
    await act('remove', n, row.querySelector('.remove'))
    if (rows.length !== 999 || row.isConnected) throw Error('Remove failed')
    await act('clear', n)
    if (rows.length) throw Error('Reset failed')
  }
  await act('grid', 0)
  for (let n = 0; n < count; n++) {
    await act('one', n)
    if (cells.length !== 10000 || cells[0].textContent !== String(n + 1)) throw Error('Counter failed')
  }
  await act('clear', count)
  if (cells.length) throw Error('Counter reset failed')
  performance.clearMarks()
}
const browser = await launch()
const server = await serve()
const samples = {}
try {
  if (browser.version() !== original.browser) throw Error('Browser changed since the comparison')
  const tabs = {}
  for (const id of ids) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(server.base + '/compat-perf/' + id + '/')
    await page.waitForSelector('#create')
    await page.evaluate(exercise, 2)
    tabs[id] = { page, session: await page.context().newCDPSession(page) }
    samples[id] = []
  }
  for (let round = 0; round < ids.length; round++) {
    for (const id of rotation(ids, round)) {
      const { page, session } = tabs[id]
      await page.bringToFront()
      await pause(300)
      samples[id].push(await measure(page, session, exercise, jobs, undefined, repeats))
    }
    console.log('Round', round + 1)
  }
  await writeFile('.bench/compat-interactions.json', JSON.stringify({
    baseline: original.baseline, browser: browser.version(), samples,
  }))
  for (const { before, after, metric } of original.comparisons) {
    for (const task of tasks) {
      const median = id => {
        const values = samples[id].flatMap(row => jobs.filter(job => job.startsWith(task))
          .map(job => row[job][metric])).sort((a, b) => a - b)
        const mid = values.length / 2
        return (values[mid - 1] + values[mid]) / 2
      }
      const base = median(before), candidate = median(after)
      console.log(after, metric, task, base.toFixed(3), candidate.toFixed(3),
        ((candidate / base - 1) * 100).toFixed(2) + '%')
    }
  }
} finally {
  await browser.close()
  server.close()
}
