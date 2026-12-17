// Run from the repository root after building the candidate. Keep both versions
// in the same browser and rotate first position to balance warmup and drift.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { buildBench } from './build-bench.mjs'
import { overviewBuilds } from './overview-builds.mjs'
import { serve } from './server.mjs'
import { launch } from './chrome.mjs'
import { rotation, runTab, schedule } from './stability.mjs'
import { workloads } from './workloads.mjs'

const baseline = process.argv[2] ?? '5923919da27ef8eeeb5f382204868824d11c437c'
if (!/^[a-f0-9]{7,40}$/.test(baseline)) throw Error('Expected a baseline commit hash')
const output = resolve('.bench/compat-perf')
await mkdir(output, { recursive: true })
const cwd = await mkdtemp(resolve('.bench/compat-baseline-'))
try {
  const archive = execFileSync('git', ['archive', baseline, 'core', 'moon.mod', 'src', 'compiler',
    'package.json', 'tsconfig.build.json', 'scripts', 'bench', 'vite.config.mjs'], { maxBuffer: 64 << 20 })
  execFileSync('tar', ['-x'], { cwd, input: archive })
  await symlink(resolve('node_modules'), resolve(cwd, 'node_modules'), 'dir')
  execFileSync('bun', ['run', 'build'], { cwd, stdio: 'inherit' })
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { buildBench } from './scripts/build-bench.mjs'
    import { overviewBuilds } from './scripts/overview-builds.mjs'
    const { rebit, jsx } = overviewBuilds()
    await buildBench({ previous: rebit, previousJSX: jsx }, process.argv[1])
  `, output], { cwd, stdio: 'inherit' })
} finally {
  await rm(cwd, { recursive: true })
}
const { rebit, jsx } = overviewBuilds()
await buildBench({ rebit, jsx }, output)
const browser = await launch()
const server = await serve()
const ids = ['previous', 'rebit', 'previousJSX', 'jsx']
const tabs = {}, samples = {}, env = schedule(true, 300)
// Two complete rotations let us distinguish a repeatable slowdown from a
// single noisy cycle without dropping any of the measured rounds.
const rounds = 2 * ids.length
const tasks = Object.keys(workloads)
function median(id, metric, names, from = 0, to = rounds) {
  const totals = samples[id].slice(from, to).map(row =>
    names.reduce((sum, task) => sum + row[task][metric], 0)).sort((a, b) => a - b)
  const mid = totals.length / 2
  return (totals[mid - 1] + totals[mid]) / 2
}
function compare(before, after, metric, names) {
  const base = median(before, metric, names)
  const candidate = median(after, metric, names)
  const change = (a, b) => 100 * (b / a - 1)
  const cycles = [0, ids.length].map(from => change(
    median(before, metric, names, from, from + ids.length),
    median(after, metric, names, from, from + ids.length)))
  return { base, candidate, delta: change(base, candidate), cycles }
}
try {
  for (const id of ids) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(server.base + '/compat-perf/' + id + '/')
    await page.waitForSelector('#create')
    tabs[id] = { page, session: await page.context().newCDPSession(page) }
    samples[id] = []
  }
  const report = { baseline, browser: browser.version(), samples, env, comparisons: [] }
  const save = () => writeFile('.bench/compat-perf.json', JSON.stringify(report, null, 2))
  for (let round = -1; round < rounds; round++) {
    const order = rotation(ids, round)
    if (round >= 0) env.rotation.push(order)
    for (const id of order) {
      const sample = await runTab(tabs[id], env, round < 0)
      if (round < 0) continue
      for (const name of tasks) {
        if (!Number.isFinite(sample[name]?.ms) || !Number.isFinite(sample[name]?.script))
          throw Error('Missing trace for ' + id + ' ' + name)
      }
      samples[id].push(sample)
    }
    console.log(round < 0 ? 'Warmup complete' : 'Round ' + (round + 1))
    await save()
  }
  for (const [before, after] of [['previous', 'rebit'], ['previousJSX', 'jsx']]) {
    for (const metric of ['script', 'ms']) {
      const total = compare(before, after, metric, tasks)
      const breakdown = Object.fromEntries(tasks.map(task => [task, compare(before, after, metric, [task])]))
      report.comparisons.push({ before, after, metric, total, breakdown })
      console.log(after, metric, total.base.toFixed(2), total.candidate.toFixed(2), total.delta.toFixed(2) + '%',
        total.delta > 5 ? 'review' : '')
      for (const [task, value] of Object.entries(breakdown)) {
        if (value.delta > 5 && value.cycles.every(d => d > 5))
          console.log('  review', task, value.base.toFixed(2), value.candidate.toFixed(2), value.delta.toFixed(2) + '%')
      }
    }
  }
  await save()
} finally {
  await browser.close()
  server.close()
}
