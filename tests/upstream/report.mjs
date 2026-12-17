import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import inventory from './inventory.cjs'

const { paths, web } = inventory
const { revision, tag, smoke } = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url)))
const groups = process.argv.includes('--repository') ? ['repository'] : ['web', 'remaining']
const results = groups.flatMap(group => {
  const report = JSON.parse(readFileSync('.bench/upstream/' + group + '/summary.json'))
  if (report.revision !== revision) throw Error('Upstream revision changed. Rerun the audit.')
  return report.results.map(result => ({ ...result, directory: group }))
})
const seen = new Set(results.map(r => r.file))
if (results.length !== paths.length || !paths.every(file => seen.has(file)))
  throw Error('Expected one result per discovered file. Rerun the complete audit.')
const browser = results.filter(r => web.includes(r.file))
const remaining = results.filter(r => !web.includes(r.file))
const selected = browser.filter(r => smoke.includes(r.file))
if (selected.length !== smoke.length) throw Error('Regression selection is missing from the web inventory')
const client = selected.filter(r => inventory.client.includes(r.file))
if (client.length !== 4) throw Error('Expected four client suites in the regression selection')
const recovery = selected.filter(r => inventory.recovery.includes(r.file))
if (recovery.length !== 3) throw Error('Expected three recovery suites in the regression selection')
const streaming = selected.filter(r => inventory.streaming.includes(r.file))
if (!streaming.length || streaming.length !== inventory.streaming.length)
  throw Error('Streaming suites are missing from the regression selection')

// A failed beforeEach produces one failure per case. Count explicit resolution
// errors without treating every failing test in that file as blocked.
function missingImports(rows) {
  const counts = new Map()
  const failed = rows.filter(r => r.failed)
  for (const [file, entries] of Object.entries(
    Object.groupBy(failed, r => r.directory + '/' + r.log.replace(/\.log$/, '.json'))
  )) {
    const suites = JSON.parse(readFileSync('.bench/upstream/' + file)).testResults
    for (const entry of entries) {
      const suite = suites.find(r => r.name.endsWith('/' + entry.file))
      const failed = suite.assertionResults.filter(test => test.status === 'failed')
      if (failed.length !== entry.failed) throw Error('Stale Jest output for ' + entry.file)
      for (const test of failed) {
        const name = test.failureMessages[0]?.trim().match(/^(?:Error: )?Cannot find module '([^']+)'/)?.[1]
        if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
      }
    }
  }
  return counts
}

const url = 'https://github.com/facebook/react/blob/' + revision + '/'
const lines = [
  '# React ' + tag + ' production test audit',
  '',
  'Rebit runs its own renderer in Jest. The [test setup](../../README.md#upstream-react-tests) describes the flags, adapters and limitations. These counts measure the discovered tests. They cannot establish a percentage of application compatibility.',
  '',
  '## Suite outcomes',
  '',
  '| Group | Files | Passed | Failed | Skipped | Errors | Crashes | Timeouts |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
]
function row(...cells) {
  lines.push('| ' + cells.join(' | ') + ' |')
}
const sets = [
  ['Web', browser],
  ['Other repository suites', remaining],
  ['Regression selection within web', selected],
  ['Streaming, static rendering and resources within web', streaming],
  ['Image loading, async rendering, fragment refs and update batching within web', client],
  ['Error boundaries, forms and Suspense scheduling within web', recovery],
]
for (const [label, rows] of sets) {
  row(
    label,
    rows.length,
    ...['passed', 'failed', 'skipped', 'error', 'crash', 'timeout'].map(
      status => rows.filter(r => r.status === status).length
    )
  )
}
lines.push(
  '',
  '## Case outcomes',
  '',
  '| Group | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |',
  '| --- | ---: | ---: | ---: | ---: |'
)
function cases(rows) {
  return Object.fromEntries(
    ['asserted', 'unasserted', 'failed', 'skipped'].map(key => [
      key,
      rows.reduce((total, r) => total + r[key], 0),
    ])
  )
}
for (const [label, rows] of sets) row(label, ...Object.values(cases(rows)))

lines.push(
  '',
  'The web counts include the regression selection and all three subsets. Run the subsets with `bun run test:react:client`, `bun run test:react:streaming` or `bun run test:react:recovery`. Cases without Jest assertions include development diagnostics omitted in production. A suite that cannot start contributes no case results. A missing import in a test setup hook can fail every case in a suite.',
  ''
)
function link(file) {
  return '[' + basename(file) + '](' + url + file + ')'
}
for (const [heading, rows] of [
  ['Image loading, async rendering, fragment refs and update batching', client],
  ['Error boundaries, forms and Suspense scheduling', recovery],
]) {
  lines.push(
    '## ' + heading,
    '',
    '| Upstream file | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |',
    '| --- | ---: | ---: | ---: | ---: |'
  )
  for (const r of rows) row(link(r.file), r.asserted, r.unasserted, r.failed, r.skipped)
  lines.push('')
}
lines.push(
  '## Failed or skipped web suites',
  '',
  'Open a suite to read the pinned upstream test. Use the filename as the filter in `bun run test:react:web` to investigate it locally.',
  '',
  '| Upstream file | Outcome | Failed cases | Passed cases | Skipped cases |',
  '| --- | --- | ---: | ---: | ---: |'
)
const broken = r => r.status !== 'passed' && r.status !== 'skipped'
for (const r of browser.filter(r => r.status !== 'passed').sort((a, b) => b.failed - a.failed || a.file.localeCompare(b.file))) {
  row(link(r.file), r.status, r.failed, r.asserted + r.unasserted, r.skipped)
}
const missing = missingImports(remaining)
const totalMissing = [...missing.values()].reduce((a, b) => a + b, 0)
lines.push(
  '',
  '## Other repository suites',
  '',
  'This group includes build and DevTools tests, private React internals, other renderers and tests of the development tools themselves. Missing imports such as `react-noop-renderer` can prevent these suites from exercising Rebit at all.',
  '',
  'In this group, ' +
    totalMissing +
    ' failed cases start with a missing-module error. This count excludes files that failed before Jest could run any cases.',
  '',
  '| Most frequent missing imports | Failed cases |',
  '| --- | ---: |'
)
for (const [name, n] of [...missing].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8))
  row('`' + name + '`', n)
lines.push(
  '',
  '| Dependency or package group | Files | Passed | Skipped | Failed or blocked |',
  '| --- | ---: | ---: | ---: | ---: |'
)
for (const [name, rows] of Object.entries(Object.groupBy(remaining, r => r.group)).sort(([a], [b]) =>
  a.localeCompare(b)
)) {
  row(
    name.replace(/^other:/, ''),
    rows.length,
    rows.filter(r => r.status === 'passed').length,
    rows.filter(r => r.status === 'skipped').length,
    rows.filter(broken).length
  )
}
lines.push(
  '',
  'Regenerate this file with `bun run test:react:report --write` after the web and remaining runs. Use `--repository` when reporting a single `test:react:all` run.'
)
if (process.argv.includes('--write')) {
  const summarize = rows => ({
    suites: rows.length,
    passedSuites: rows.filter(r => r.status === 'passed').length,
    skippedSuites: rows.filter(r => r.status === 'skipped').length,
    ...cases(rows),
  })
  const development = JSON.parse(readFileSync('.bench/upstream-dev/web/summary.json'))
  if (development.revision !== revision || development.results.length !== web.length ||
    !web.every(file => development.results.some(row => row.file === file)))
    throw Error('Run the complete pinned development web audit before writing the site summary.')
  const summary = {
    tag,
    revision,
    web: summarize(browser),
    streaming: summarize(streaming),
    development: summarize(development.results),
    recovery: summarize(recovery),
    client: summarize(client),
  }
  writeFileSync(new URL('./RESULTS.md', import.meta.url), lines.join('\n') + '\n')
  writeFileSync(new URL('./summary.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n')
} else console.log(lines.join('\n'))
