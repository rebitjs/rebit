import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { basename, join, relative } from 'node:path'
import inventory from './inventory.cjs'

// The categories refer to upstream gates in the pinned release. Fail closed
// when a new release introduces skipped suites until their gates are reviewed.
const base = '.bench/upstream/web'
const read = file => JSON.parse(readFileSync(join(base, file)))
const report = read('summary.json')
const suites = new Set(inventory.web)
function checkInventory(report) {
  const found = new Set(report.results.map(row => row.file))
  if (report.revision !== revision || report.results.length !== suites.size ||
    found.size !== suites.size || [...found].some(file => !suites.has(file)))
    throw Error('Run the complete pinned web suite first')
}
const { revision } = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url)))
checkInventory(report)
function skipped(suite, title) {
  if (/HydrationDiff|TestUtilsAct/.test(suite)) return 'development'
  if (suite === 'ReactStrictMode') return /legacy roots|legacy context API/.test(title) ? 'legacy' : 'development'
  if (suite === 'DOMPluginEventSystem' && title.includes('disjointed comment roots')) return 'feature-gated'
  if (/findDOMNodeFB|DOMPluginEventSystem/.test(suite)) return 'environment'
  if (suite === 'ReactDOMSingletonComponents') {
    if (title.includes('legacy mode')) return 'legacy'
    if (title.includes('double invoking')) return 'development'
    return 'upstream-disabled'
  }
  if (suite === 'ReactDOMFloat' && title === 'can delay commit until css resources error') return 'upstream-disabled'
  if (suite === 'ReactDOMTextComponent') return 'upstream-disabled'
  if (suite === 'ReactDOMFizzServer') {
    if (title.includes('legacy context')) return 'legacy'
    if (title.includes('owner stacks')) return 'development'
    if (title.includes('server errors and hydration')) return 'upstream-disabled'
    return 'feature-gated'
  }
  if (suite === 'ReactUpdates' && title.startsWith('delays sync')) return 'environment'
  if (/^ReactDOM(Activity|FizzStaticBrowser|FizzSuspenseList|FizzViewTransition|Float|ServerIntegrationUserInteraction|ServerSuspense|SrcObject|TestSelectors|UseId|ViewTransition)$|^ReactUpdates$/.test(suite))
    return 'feature-gated'
  if (/Legacy|^(ReactComponent|ReactErrorBoundaries|ReactCompositeComponentState|ReactDOM|ReactDOMComponent|ReactDOMFiber|ReactDOMFiberAsync|ReactDOMHooks|ReactDOMInput|ReactDOMSelect|ReactDOMSuspensePlaceholder|ReactFunctionComponent|ReactMountDestruction|ReactServerRendering|EnterLeaveEventPlugin|ReactFlushSync|ReactSuspense|ReactSuspenseEffectsSemanticsDOM|createReactClassIntegration|ReactContextValidator)$/.test(suite))
    return 'legacy'
  throw Error('Unclassified skipped suite ' + suite)
}
// Match by upstream path and full test name, preserving duplicate titles in order.
const compare = process.argv.includes('--development')
const dev = new Map()
const developmentCases = []
const consoleChecks = new Map()
const batches = new Set()
let developmentReport
function readChecks(root, log) {
  if (batches.has(log)) return
  batches.add(log)
  const rows = readFileSync(join(root, log.replace('.log', '.checks.jsonl')), 'utf8')
  for (const line of rows.split('\n')) {
    if (!line) continue
    const [file, name, count] = JSON.parse(line)
    const key = relative(inventory.root, file) + ':' + name
    if (!consoleChecks.has(key)) consoleChecks.set(key, [])
    consoleChecks.get(key).push(count)
  }
}
function coverage(file, test, checks) {
  if (test.status !== 'passed') return test.status
  if (test.numPassingAsserts > 0) return 'Jest assertion'
  if (checks) return 'explicit console assertion'
  // expectErrors checks console spy counts only when output was logged.
  // Never count the absence of a thrown exception as a positive assertion.
  if (file.includes('ReactDOMServerIntegration')) return 'server integration helper, no counted assertion'
  return 'no counted assertion'
}
function evidence(name, development) {
  if (development === 'pending') {
    if (!/ReactContextValidator|context legacy/.test(name))
      throw Error('Unreviewed production-only pass without assertions: ' + name)
    return 'legacy context, production execution only'
  }
  if (development !== 'no counted assertion') return development
  // All development tests also pass through assertConsoleLogsCleared.
  // Record the intent separately from explicitly counted assertions.
  if (/warn|valid (?:aria|nesting)|relaxes the nesting rules|suppressContentEditableWarning/i.test(name))
    return 'implicit console check'
  if (/infinite deferral|cause a cycle|re-enter hydration/.test(name)) return 'termination or re-entry check'
  if (/only assigns defaultValue/.test(name)) return 'guarded property write'
  return 'no exception during execution'
}
function classifyFailure(test) {
  const message = test.failureMessages.join('\n')
  if (/exceeded timeout|timed out/i.test(message)) return 'timeout'
  if (/snapshot/i.test(message) && /toMatch.*Snapshot/.test(message)) return 'snapshot difference'
  if (/assertConsole|asserConsoleLogsCleared|Expected (errors|warnings)/.test(message)) return 'diagnostic mismatch'
  return 'observable difference'
}
if (compare) {
  const root = '.bench/upstream-dev/web'
  const audit = developmentReport = JSON.parse(readFileSync(join(root, 'summary.json')))
  checkInventory(audit)
  for (const row of audit.results) {
    readChecks(root, row.log)
    const suites = JSON.parse(readFileSync(join(root, row.log.replace('.log', '.json')))).testResults
    const suite = suites.find(s => s.name.endsWith('/' + row.file))
    if (!suite) throw Error('Missing development results for ' + row.file)
    for (const test of suite.assertionResults) {
      const key = row.file + ':' + test.fullName
      const checks = ['passed', 'failed'].includes(test.status) ? consoleChecks.get(key)?.shift() : undefined
      if (test.status === 'passed' && checks === undefined)
        throw Error('Missing console assertion record for ' + key)
      const outcome = coverage(row.file, test, checks)
      if (test.status !== 'passed' || !test.numPassingAsserts) {
        const category = test.status === 'failed' ? classifyFailure(test)
          : test.status === 'passed' ? outcome
          : skipped(basename(row.file).split('-test')[0], test.title)
        developmentCases.push({ file: row.file, name: test.fullName, status: test.status, category, checks, log: row.log })
      }
      if (!dev.has(key)) dev.set(key, [])
      dev.get(key).push(outcome)
    }
  }
}
const cases = []
for (const row of report.results) {
  const suite = read(row.log.replace('.log', '.json')).testResults.find(s => s.name.endsWith('/' + row.file))
  if (!suite) throw Error('Missing results for ' + row.file)
  for (const test of suite.assertionResults) {
    const development = compare ? dev.get(row.file + ':' + test.fullName)?.shift() ?? 'no match' : undefined
    const status = test.status
    if (status === 'passed' && test.numPassingAsserts > 0) continue
    const category = status === 'pending' || status === 'todo'
      ? skipped(basename(row.file).split('-test')[0], test.title)
      : status === 'passed' ? 'no Jest assertion' : status
    const observed = compare && status === 'passed' ? evidence(test.fullName, development) : undefined
    cases.push({ file: row.file, name: test.fullName, status, category, development, observed })
  }
}
function summarize(rows) {
  return Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.category)).map(([k, v]) => [k, v.length]))
}
// Host-specific upstream assertions cannot be run against the DOM verbatim.
// Keep the original suite and its public behavior together with the fixture
// in which a DOM equivalent belongs. This is a work list, not a pass count.
function review(group, file) {
  const name = basename(file).split('-test')[0]
  if (!/^(noop-renderer|react-internals|test-renderer|react-build|other:(scheduler|use-subscription|use-sync-external-store|react-refresh|react-is))$/.test(group))
    return ['outside web target']
  if (/ReactServer|DevTools|Persistent|Legacy|SubtreeFlags|WrongReturnPointer|FiberHostContext|ReactUpdaters|ReactScope|PerformanceTrack|TransitionTracing|Reflection/.test(name))
    return ['renderer-specific or excluded feature']
  if (/SuspenseList|SuspenseCallback|CPUSuspense/.test(name)) return ['feature-gated']
  if (group === 'other:react-refresh') return ['Fast Refresh', 'refresh']
  if (group === 'other:react-is' || group === 'react-build' || /forwardRef|Profiler|ActWarnings|IsomorphicAct|RendererAct|OwnerStacks|ErrorStacks/.test(name))
    return ['public API and diagnostics', 'public-api']
  if (/Hydration/.test(name)) return ['selective hydration', 'vite-ssr']
  if (/EventListeners|Selection|CharacterOffset/.test(name)) return ['DOM and events', 'compat']
  if (/ExternalStore|subscription|external-store/.test(name + group)) return ['external stores', 'lifecycle']
  if (/Suspense|Activity|Lazy|AsyncActions|ReactUse|Cache/.test(name)) return ['Suspense and asynchronous rendering', 'lifecycle']
  if (group === 'other:scheduler' || /Transition|Deferred|Incremental|Batching|Interleaved|Expiration|Scheduler|Priority|Concurrent/.test(name))
    return ['scheduling and interruption', 'scheduling']
  return ['reconciliation and hooks', 'lifecycle']
}
const excluded = []
for (const [group, files] of Object.entries(inventory.groups)) {
  for (const file of files) {
    if (inventory.web.includes(file)) continue
    const [category, fixture] = review(group, file)
    if (fixture && !existsSync('tests/' + fixture + '.mjs')) throw Error('Missing fixture for ' + file)
    excluded.push({ group, file, category, target: fixture && 'tests/' + fixture + '.mjs' })
  }
}
const summary = { cases: summarize(cases), excluded: summarize(excluded) }
if (compare) {
  summary.developmentCases = summarize(developmentCases)
  const unasserted = cases.filter(row => row.status === 'passed')
  summary.developmentOutcomes = Object.fromEntries(
    Object.entries(Object.groupBy(unasserted, row => row.development)).map(([key, rows]) => [key, rows.length]))
  summary.evidence = Object.fromEntries(
    Object.entries(Object.groupBy(unasserted, row => row.observed)).map(([key, rows]) => [key, rows.length]))
}
writeFileSync(join(base, 'gaps.json'), JSON.stringify({ revision, summary, cases, developmentCases, excluded }, null, 2))
console.log(summary)

// A newly skipped test must not turn a red run green. Include duplicate
// titles and the classification so even equal-count substitutions are visible.
function fingerprint(rows) {
  const records = rows.map(row => JSON.stringify([row.file, row.name, row.category])).sort()
  return createHash('sha256').update(records.join('\n')).digest('hex')
}
const reviewed = new URL('./coverage.json', import.meta.url)
function reviewTables() {
  const lines = [
    '# React web audit inventory', '',
    'Generated for [' + revision.slice(0, 12) + '](https://github.com/facebook/react/tree/' + revision +
      ') by [gaps.mjs](gaps.mjs). See the [compatibility matrix](../../COMPATIBILITY.md) for reproduction steps and totals.',
    '', '## Web suites', '',
    'Counts group the cases within each suite. The final column describes the development evidence for production passes that recorded no Jest assertions. A dash means no cases in that group.',
    '', '| Pinned source | Production skips | Development skips | Production passes without Jest assertions |',
    '| --- | --- | --- | --- |',
  ]
  function counts(rows, field = 'category') {
    return Object.entries(Object.groupBy(rows, r => r[field])).sort(([a], [b]) => a.localeCompare(b))
      .map(([label, items]) => label.replace(/^other:/, '') + ' (' + items.length + ')').join('<br>') || '–'
  }
  const skipped = row => row.status === 'pending' || row.status === 'todo'
  for (const file of [...suites].sort()) {
    const prod = cases.filter(row => row.file === file)
    const dev = developmentCases.filter(row => row.file === file && skipped(row))
    if (!prod.length && !dev.length) continue
    const link = '[' + basename(file) + '](https://github.com/facebook/react/blob/' + revision + '/' + file + ')'
    lines.push('| ' + [link, counts(prod.filter(skipped)), counts(dev),
      counts(prod.filter(row => row.status === 'passed'), 'observed')].join(' | ') + ' |')
  }
  lines.push('', '## Other repository suites', '',
    'Fixture links identify where the public behavior is exercised or tracked. They do not represent passes of the original renderer-specific tests.', '',
    '| Classification | Fixture | Suites |', '| --- | --- | --- |')
  for (const [label, rows] of Object.entries(Object.groupBy(excluded, row => row.category))) {
    const target = rows[0].target
    const link = target ? '[' + basename(target) + '](../../' + target + ')' : '–'
    const list = label === 'outside web target' ? counts(rows, 'group') :
      rows.map(row => basename(row.file)).join('<br>')
    lines.push('| ' + label + ' (' + rows.length + ') | ' + link + ' | ' + list + ' |')
  }
  return lines.join('\n') + '\n'
}
const production = { ...report.cases, fingerprint: fingerprint(cases) }
const baseline = { revision, production, excluded: fingerprint(excluded) }
if (compare) baseline.development = { ...developmentReport.cases, fingerprint: fingerprint(developmentCases) }
if (process.argv.includes('--record')) {
  assert.ok(compare && !report.cases.failed && !developmentReport.cases.failed)
  assert.ok(!summary.developmentOutcomes['no match'])
  writeFileSync(new URL('./REVIEW.md', import.meta.url), reviewTables())
  writeFileSync(reviewed, JSON.stringify(baseline, null, 2) + '\n')
} else {
  const expected = JSON.parse(readFileSync(reviewed))
  if (!compare) delete expected.development
  assert.deepEqual(baseline, expected, 'Audit coverage changed. Review gaps.json against the pinned cases.')
}
