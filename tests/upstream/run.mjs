import { spawn } from 'node:child_process'
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { basename, relative, resolve } from 'node:path'
import inventory from './inventory.cjs'

const { root, web, paths, groups } = inventory
const args = process.argv.slice(2)
const remaining = args.includes('--remaining')
const repository = remaining || args.includes('--repository')
const patterns = args.filter(a => a !== '--repository' && a !== '--remaining')
const filter = new RegExp(patterns.join('|'))
const subsets = new Map([
  ['--streaming', inventory.streaming],
  ['--recovery', inventory.recovery],
  ['--client', inventory.client],
])
const files =
  (patterns.length === 1 ? subsets.get(patterns[0]) : undefined) ??
  (repository ? paths : web).filter(path => (!remaining || !web.includes(path)) && filter.test(path))
if (!files.length) throw Error('No matching upstream suites')
const dir = resolve(
  process.env.REBIT_DEV ? '.bench/upstream-dev' : '.bench/upstream',
  patterns.length ? 'focused' : remaining ? 'remaining' : repository ? 'repository' : 'web'
)
mkdirSync(dir, { recursive: true })
rmSync(dir + '/summary.json', { force: true })
const timeout = Number(process.env.REBIT_SUITE_TIMEOUT || 120000)
if (!Number.isFinite(timeout) || timeout <= 0) throw Error('REBIT_SUITE_TIMEOUT must be positive')
const results = []
const groupByFile = new Map(
  Object.entries(groups).flatMap(([group, files]) => files.map(file => [file, group]))
)
let serial = 0

// A crashing environment or stuck render must never suppress unrelated results.
// Retry smaller batches until the offending file has its own diagnostic.
async function run(batch) {
  const name = String(++serial).padStart(3, '0')
  const base = dir + '/' + name
  const json = base + '.json'
  rmSync(json, { force: true })
  const checks = base + '.checks.jsonl'
  writeFileSync(checks, '')
  const fd = openSync(base + '.log', 'w')
  const child = spawn(
    process.execPath,
    [
      '--experimental-vm-modules',
      // Use a consistent stack budget across V8 versions. With Node 27's
      // default, even the same recursive function can overflow or finish.
      '--stack-size=768',
      '--max-old-space-size=768',
      'node_modules/jest/bin/jest.js',
      '--config',
      'tests/upstream/jest.config.cjs',
      '--runInBand',
      '--ci',
      '--silent',
      '--forceExit',
      '--testTimeout=2500',
      '--json',
      '--outputFile=' + json,
      '--runTestsByPath',
      ...batch.map(file => resolve(root, file)),
    ],
    {
      env: {
        ...process.env,
        npm_lifecycle_event: 'test:react:jest',
        REBIT_CHECKS: checks,
        REBIT_UPSTREAM: repository ? 'repository' : 'web',
      },
      stdio: ['ignore', fd, fd],
    }
  )
  closeSync(fd)
  const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
  const exit = await new Promise(resolve => child.on('close', (code, signal) => resolve(signal ?? code)))
  clearTimeout(timer)
  let reports
  try {
    reports = JSON.parse(readFileSync(json, 'utf8')).testResults
  } catch {}
  if (!reports && batch.length > 1) {
    const mid = Math.ceil(batch.length / 2)
    await run(batch.slice(0, mid))
    await run(batch.slice(mid))
    return
  }
  for (const file of batch) {
    const suite = reports?.find(r => relative(root, r.name) === file)
    const cases = suite?.assertionResults || []
    const passed = cases.filter(t => t.status === 'passed')
    const asserted = passed.filter(t => t.numPassingAsserts > 0).length
    const failed = cases.filter(t => t.status === 'failed').length
    const status = !suite
      ? child.killed
        ? 'timeout'
        : 'crash'
      : failed
        ? 'failed'
        : suite.status === 'failed' || (exit !== 0 && !reports.some(r => r.status === 'failed'))
          ? 'error'
          : passed.length
            ? 'passed'
            : 'skipped'
    const result = {
      file,
      group: groupByFile.get(file),
      status,
      asserted,
      unasserted: passed.length - asserted,
      failed,
      skipped: cases.length - passed.length - failed,
      log: name + '.log',
    }
    results.push(result)
    console.log(
      `[${results.length}/${files.length}] ${status} ${basename(file)}  ${passed.length} passed, ${failed} failed (${result.log})`
    )
  }
}

const batches = []
let next = []
for (const file of files) {
  if (
    statSync(resolve(root, file)).size > 95000 ||
    /Fizz|Float|Hydration|ReactUpdates-|ReactErrorBoundaries|ReactDOMForm-test|ReactDOMSingletonComponents|ReactDOMServerIntegrationHooks|ReactDOMFiber-test|ReactClassEquivalence|ReactDOMServerIntegration(Attributes|Elements)/.test(
      file
    )
  )
    batches.push([file])
  else {
    next.push(file)
    if (next.length === 8) {
      batches.push(next)
      next = []
    }
  }
}
if (next.length) batches.push(next)
async function worker() {
  while (batches.length) await run(batches.shift())
}
await Promise.all([worker(), remaining ? undefined : worker()])
const sums = Object.fromEntries(
  ['asserted', 'unasserted', 'failed', 'skipped'].map(k => [k, results.reduce((a, b) => a + b[k], 0)])
)
const counts = Object.fromEntries(
  Object.entries(Object.groupBy(results, r => r.status)).map(([k, v]) => [k, v.length])
)
const report = {
  revision: JSON.parse(readFileSync('tests/upstream/manifest.json')).revision,
  inventory: paths.length,
  groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])),
  suites: counts,
  cases: sums,
  results: results.sort((a, b) => a.file.localeCompare(b.file)),
}
writeFileSync(dir + '/summary.json', JSON.stringify(report, null, 2) + '\n')
console.log('Suites', counts, '\nCases', sums, '\nResults', relative(process.cwd(), dir) + '/summary.json')
if (results.some(r => r.status !== 'passed' && r.status !== 'skipped')) process.exitCode = 1
