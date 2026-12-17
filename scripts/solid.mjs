import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import { parseArgs } from 'node:util'
import { buildBench, variants } from './build-bench.mjs'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { rotation, runTab, schedule } from './stability.mjs'
import { reportOverview } from './overview-report.mjs'
import { report } from './solid-report.mjs'

const started = performance.now()
const { values } = parseArgs({ allowNegative: true, options: {
  stable: { type: 'boolean' }, 'settle-ms': { type: 'string' },
  'confirm-overview': { type: 'boolean' },
  fast: { type: 'boolean' }, quick: { type: 'boolean' },
  rounds: { type: 'string' }, warmup: { type: 'string' },
} })
const fast = !!(values.fast || values.quick)
if (fast && values.stable) throw Error('--stable requires through-paint mode')
const overview = values['confirm-overview']
  ? JSON.parse(await readFile('results/overview/raw.json','utf8')) : null
if (overview && (fast || values.stable !== undefined || values['settle-ms'] !== undefined))
  throw Error('Confirmation uses the pacing and timing mode of the saved overview')
const pacing = overview
  ? schedule(overview.environment.stable,overview.environment.settleMs)
  : schedule(values.stable ?? !fast, values['settle-ms'])
const rounds = Number(values.rounds ?? (overview ? 8 : fast ? 6 : 4))
const warmup = Number(values.warmup ?? (overview || fast ? 2 : 1))
if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(warmup) || warmup < 0)
  throw new Error('Use a positive integer for --rounds and a nonnegative integer for --warmup')

const builds = { rebit: ['hybrid', [], { delegateClicks: true }], solid: variants.solid }
const ids = Object.keys(builds)
const bundle = overview ? 'overview' : 'solid-pair'
const output = overview ? 'results/overview' : fast ? 'results/solid/fast' : 'results/solid'
const viewport = overview?.environment.viewport ?? { width: 1280, height: 800 }
const { devDependencies } = JSON.parse(await readFile('package.json', 'utf8'))
if (!overview) await buildBench(builds, '.bench/'+bundle)
await mkdir(output, { recursive: true })
const browser = await launch()
const server = await serve({ isolated: fast })
const environment = { date: new Date().toISOString(), chrome: browser.version(), cpu: cpus()[0].model,
  solid: overview?.environment.versions['solid-js'] ?? devDependencies['solid-js'], viewport, fast, warmup, rounds, order: ids, ...pacing }
const results = {}
try {
  if (overview) {
    for (const key of ['chrome','cpu','cooldownMs'])
      assert.deepEqual(environment[key],overview.environment[key],'Overview environment changed for '+key)
  }
  const tabs = {}, errors = []
  for (const id of ids) {
    const dir = '.bench/' + bundle + '/' + id + '/assets/'
    const assets = []
    for (const name of await readdir(dir)) {
      const file = await readFile(dir + name)
      assets.push({ name, bytes: file.length, sha256: createHash('sha256').update(file).digest('hex') })
    }
    if (overview) {
      // Use the exact production files whose hashes were saved in the main run.
      const expected = overview.results[id].assets
      assert.deepEqual(assets,expected.map(({name,bytes,sha256})=>({name,bytes,sha256})), 'Overview bundle changed')
    }
    const page = await browser.newPage({ viewport })
    page.on('pageerror', error => errors.push(error))
    const session = await page.context().newCDPSession(page)
    await page.goto(server.base + '/' + bundle + '/' + id + '/')
    await page.waitForSelector('#create')
    if (fast && !await page.evaluate(() => crossOriginIsolated)) throw Error('High resolution clock unavailable')
    tabs[id] = { page, session }
    results[id] = { assets: overview ? overview.results[id].assets : assets, samples: [] }
  }
  for (let i = -warmup; i < rounds; i++) {
    const order = rotation(ids,i)
    if (i >= 0) environment.rotation.push(order)
    for (const id of order) {
      const sample = await runTab(tabs[id], environment, i < 0)
      if (errors.length) throw errors[0]
      if (i >= 0) results[id].samples.push(sample)
    }
    console.log(i < 0 ? 'Warmup '+(i+warmup+1)+'/'+warmup : 'Round '+(i+1)+'/'+rounds)
  }
} finally {
  await browser.close()
  server.close()
}
environment.seconds = +((performance.now() - started)/1000).toFixed(1)
const filename = overview ? 'confirmation.json' : 'raw.json'
await writeFile(output + '/' + filename, JSON.stringify({ environment, results }, null, 2) + '\n')
if (overview) await reportOverview(output)
else await report(output)
