import rebit from 'rebitjs/compiler'
import { overviewBuilds, plainJSX } from './overview-builds.mjs'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { buildBench } from './build-bench.mjs'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { rotation, runTab, schedule } from './stability.mjs'
import { reportOverview, summarize } from './overview-report.mjs'

const started = performance.now()
const { values } = parseArgs({ allowNegative: true, options: {
  defaults: { type: 'boolean' }, fast: { type: 'boolean' }, cold: { type: 'boolean' }, headed: { type: 'boolean' }, stable: { type: 'boolean' }, 'settle-ms': { type: 'string' },
  passes: { type: 'string' }, rounds: { type: 'string' }, warmup: { type: 'string' },
  'compare-previous': { type: 'boolean' },
} })
const comparePrevious = values['compare-previous']
const fast = values.fast ?? false
const cold = values.cold ?? false
if (fast && (values.defaults || comparePrevious)) throw Error('Use --fast with the current overview')
if (cold && (fast || values.defaults || comparePrevious || Number(values.warmup ?? 0)))
  throw Error('Use --cold with the full overview and zero warm-up rounds')
const pacing = schedule(!fast && (values.stable ?? true), fast ? '0' : values['settle-ms'])
const compiled = []
const defaults = values.defaults
if (defaults && comparePrevious) throw Error('Use --compare-previous with the full overview')
const suite = defaults ? 'defaults' : 'overview'
const all = overviewBuilds(compiled)
const builds = defaults ? {
  react: ['react', [], false, [plainJSX]],
  compiler: all.compiler,
  jsx: ['react', [], false, [plainJSX, rebit({ autoMemo: true })]],
} : all
const ids = Object.keys(builds)
const rounds = Number(values.passes ?? values.rounds ?? (comparePrevious ? 2 * (ids.length + 1) : defaults ? 2 * ids.length : fast || cold ? 3 : 5))
const warmup = Number(values.warmup ?? (cold ? 0 : defaults || comparePrevious ? 2 : 1))
if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(warmup) || warmup < 0)
  throw Error('Expected a positive pass count and nonnegative --warmup')

const output = 'results/'+suite
const viewport = { width: 1280, height: 800 }
const { devDependencies } = JSON.parse(await readFile('package.json', 'utf8'))
const versions = Object.fromEntries(['react','react-dom','babel-plugin-react-compiler','solid-js','preact','@preact/signals','vue','svelte']
  .map(name => [name, devDependencies[name]]))
// Keep the previous renderer in the same rotation as every new build. Only
// accept its production assets if they match the last saved run exactly.
if (comparePrevious) {
  const prior = JSON.parse(await readFile(output+'/raw.json', 'utf8'))
  const src = '.bench/overview/rebit', dest = '.bench/overview/previous'
  for (const asset of prior.results.rebit.assets) {
    const bytes = await readFile(src+'/assets/'+asset.name)
    if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256)
      throw Error('Previous Rebit assets do not match the saved run')
  }
  await rm(dest, {recursive:true, force:true})
  await cp(src, dest, {recursive:true})
  ids.splice(1,0,'previous')
}
const bundleDir = cold ? suite+'-cold' : suite
await buildBench(builds, '.bench/'+bundleDir)
console.log('React Compiler', compiled)
await mkdir(output, { recursive: true })
const headed = values.headed ?? false
const server = await serve()
const environment = { date: new Date().toISOString(), headed, fast, cold, cpu: cpus()[0].model,
  versions, compiled, viewport, warmup, rounds, order: ids, ...pacing }
const results = {}
const saveProgress = () => writeFile('.bench/'+bundleDir+'-progress.json', JSON.stringify({ environment, results }))
async function openBrowser() {
  const browser = await launch({ headless: !headed, windowSize: viewport })
  environment.chrome = browser.version()
  return browser
}
async function collectAssets(id) {
  const dir = '.bench/'+bundleDir+'/' + id + '/assets/'
  const assets = []
  for (const name of await readdir(dir)) {
    const file = await readFile(dir + name)
    assets.push({ name, bytes: file.length, gzip: gzipSync(file).length,
      sha256: createHash('sha256').update(file).digest('hex') })
  }
  return assets
}
async function openPage(browser, id) {
  results[id] ??= { assets: await collectAssets(id), samples: [] }
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', error => errors.push(error))
  const session = await page.context().newCDPSession(page)
  if (cold) await page.bringToFront()
  await page.goto(server.base + '/'+bundleDir+'/' + id + '/')
  await page.waitForSelector('#create')
  const size = await page.evaluate(() => ({
    width: innerWidth, height: innerHeight, outerWidth, outerHeight, scale: devicePixelRatio,
  }))
  const windowSize = { width: size.outerWidth, height: size.outerHeight }
  environment.windowSize ??= windowSize
  if (size.width !== viewport.width || size.height !== viewport.height || size.scale !== 1 ||
      windowSize.width !== environment.windowSize.width || windowSize.height !== environment.windowSize.height)
    throw Error('Unexpected browser dimensions for '+id+': '+JSON.stringify(size))
  if (cold) {
    const paint = await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime)
    const startup = results[id].startup ??= []
    startup.push(await paint.jsonValue())
  }
  return { page, session, errors }
}
async function measure(tabs, id, index) {
  const tab = tabs[id]
  const sample = await runTab(tab, environment, index < 0)
  if (tab.errors.length) throw tab.errors[0]
  if (index >= 0) results[id].samples.push(sample)
}
try {
  const browser = await openBrowser()
  try {
    const tabs = {}
    if (!cold) for (const id of ids) tabs[id] = await openPage(browser, id)
    for (let i = -warmup; i < rounds; i++) {
      const order = rotation(ids,i)
      if (i >= 0) environment.rotation.push(order)
      for (const id of order) {
        if (cold) tabs[id] = await openPage(browser, id)
        try {
          await measure(tabs, id, i)
        } finally {
          if (cold) await tabs[id].page.close()
        }
      }
      console.log(i < 0 ? 'Warmup '+(i+warmup+1)+'/'+warmup : 'Round '+(i+1)+'/'+rounds)
      await saveProgress()
    }
  } finally {
    await browser.close()
  }
} finally {
  server.close()
}
environment.seconds = +((performance.now() - started)/1000).toFixed(1)
if (fast || cold) {
  const prefix = cold ? 'cold' : 'fast'
  const raw = { environment, results }
  await writeFile(output + '/'+prefix+'-raw.json', JSON.stringify(raw, null, 2) + '\n')
  await writeFile(output + '/'+prefix+'-summary.json', JSON.stringify(summarize(raw), null, 2) + '\n')
} else {
  // Replays and instrumentation only describe the files in the prior run.
  await rm(output + '/parity.json', { force: true })
  await rm(output + '/confirmation.json', { force: true })
  await rm(output + '/host-calls.json', { force: true })
  await rm(output + '/replacement-probe.json', { force: true })
  await rm(output + '/replacement-first.json', { force: true })
  await writeFile(output + '/raw.json', JSON.stringify({ environment, results }, null, 2) + '\n')
  if (defaults) await import('./defaults-report.mjs')
  else await reportOverview(output)
}
