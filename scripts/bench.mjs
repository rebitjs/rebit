import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { cpus, totalmem, release, arch, platform } from 'node:os'
import { createHash } from 'node:crypto'
import { launch } from './chrome.mjs'
import { buildBench, variants } from './build-bench.mjs'
import { serve } from './server.mjs'
import { measure } from './trace.mjs'
import { exercise } from './workloads.mjs'

const ids = Object.keys(variants)
const quick = process.argv.includes('--quick')
const output = quick ? '.bench/quick' : 'results'
const warmup = quick ? 0 : 5, rounds = quick ? 1 : 30
const viewport = { width: 1280, height: 800 }
const rotate = n => ids.slice(n % ids.length).concat(ids.slice(0, n % ids.length))
await buildBench()
await mkdir(output, { recursive: true })
const browser = await launch()
const server = await serve()
const raw = {
  environment: {
    date: new Date().toISOString(), chrome: browser.version(), node: process.version,
    moon: execFileSync('moon', ['version', '--all'], {encoding: 'utf8'}).trim(),
    cpu: cpus()[0].model, cores: cpus().length, ram: totalmem(), os: [platform(), release(), arch()].join(' '),
    packages: JSON.parse(await readFile('package.json', 'utf8')).devDependencies,
    viewport, warmup, rounds,
  },
  results: {},
}
const save = () => writeFile('.bench/checkpoint.json', JSON.stringify(raw))
const errors = []
async function open(id) {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', e => { errors.push(e); console.error(id, e) })
  const session = await page.context().newCDPSession(page)
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await page.goto(server.base + '/' + id + '/')
  await page.waitForFunction(() => document.getElementById('create') && performance.getEntriesByName('first-contentful-paint').length > 0)
  return { page, session }
}
async function memory({page, session}) {
  const heap = async () => {
    await session.send('HeapProfiler.collectGarbage')
    const {usedSize, embedderHeapUsedSize} = await session.send('Runtime.getHeapUsage')
    const {nodes} = await session.send('Memory.getDOMCounters')
    return { usedSize, embedderHeapUsedSize, nodes }
  }
  const empty = await heap()
  await page.click('#create')
  await page.waitForFunction(() => document.querySelectorAll('tr').length === 1000)
  const mounted = await heap()
  await page.click('#clear')
  await page.waitForFunction(() => !document.querySelector('tr'))
  const cleared = await heap()
  return { empty, mounted, cleared }
}
try {
  const tabs = {}
  for (const id of ids) {
    const dir = '.bench/' + id + '/assets/'
    const assets = []
    for (const name of await readdir(dir)) {
      const file = await readFile(dir + name)
      assets.push({ name, bytes: file.length, gzip: gzipSync(file).length, sha256: createHash('sha256').update(file).digest('hex') })
    }
    raw.results[id] = { assets, samples: [], startup: [] }
    tabs[id] = await open(id)
  }
  for (let round = -warmup; round < rounds; round++) {
    for (const id of rotate(round + warmup)) {
      const { page, session } = tabs[id]
      await page.bringToFront()
      if (round < 0) await page.evaluate(exercise)
      else raw.results[id].samples.push(await measure(page, session))
      if (errors.length) throw errors[0]
      await save()
    }
    console.log(new Date().toISOString(), round < 0 ? 'Warmup '+(round+warmup+1)+'/'+warmup : 'Measured '+(round+1)+'/'+rounds)
  }
  for (const {page} of Object.values(tabs)) await page.close()
  for (let round = 0; round < rounds; round++) {
    for (const id of rotate(round)) {
      const tab = await open(id)
      const result = raw.results[id]
      result.startup.push(await tab.page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0].startTime))
      if (round === 0) result.memory = await memory(tab)
      await tab.page.close()
      if (errors.length) throw errors[0]
    }
    await save()
    if ((round + 1) % 5 === 0) console.log('Cold loads', round+1, '/', rounds)
  }
  await writeFile(output + '/raw.json', JSON.stringify(raw, null, 2) + '\n')
} finally {
  await browser.close()
  server.close()
}

const { audit } = await import('./host-calls.mjs')
await audit(output)
const { report } = await import('./report.mjs')
await report(output)
