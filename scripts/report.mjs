import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { workloads } from './workloads.mjs'

const names = {
  react: 'React', preact: 'Preact', solid: 'SolidJS', 'preact-signals': 'Preact Signals',
  rebit: 'Rebit React', 'compiled-react': 'Compiled React TSX',
  'rebit-signals': 'Rebit Signals', 'compiled-signals': 'Compiled Signals',
}
const pairs = [['rebit', 'compiled-react'], ['rebit-signals', 'compiled-signals']]
const ids = Object.keys(names)
const jobs = Object.keys(workloads)
function stats(values) {
  const sorted = [...values].sort((a,b) => a-b)
  const n = sorted.length
  if (!n || !values.every(Number.isFinite)) throw new Error('Incomplete measurements')
  return {
    median: (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2,
    p95: sorted[Math.ceil(n * .95)-1],
  }
}
function table(headers, rows) {
  return [headers, headers.map((_,i) => i ? '---:' : ':---'), ...rows].map(row => '| ' + row.join(' | ') + ' |').join('\n')
}
function ms(value) { return value.toFixed(value < 1 ? 3 : 2) }
function size(bytes) { return (bytes / 1024).toFixed(2) }
function heap(bytes) { return (bytes / 1048576).toFixed(2) }

export async function report(dir = 'results') {
  const { environment: env, results } = JSON.parse(await readFile(dir+'/raw.json', 'utf8'))
  let prepaint = 0
  const metrics = {}, footprint = []
  for (const id of ids) {
    const {samples, startup, assets, memory} = results[id]
    if (samples.length !== env.rounds || startup.length !== env.rounds) throw Error('Wrong sample count for ' + id)
    metrics[id] = {}
    for (const job of jobs) {
      prepaint += samples.filter(s => !s[job].paint).length
      metrics[id][job] = {
        ms: stats(samples.map(s => s[job].ms)), script: stats(samples.map(s => s[job].script)),
      }
    }
    const cold = stats(startup)
    const gzip = ext => size(assets.filter(a=>a.name.endsWith(ext)).reduce((acc,a) => acc+a.gzip, 0))
    footprint.push([names[id], ms(cold.median), ms(cold.p95), gzip('.js'), gzip('.wasm'), gzip(''),
      ...['empty', 'mounted','cleared'].map(phase => heap(memory[phase].usedSize)),
      memory.cleared.nodes - memory.empty.nodes])
  }
  const header = ['Framework', 'FCP ms', 'FCP p95', 'JS KiB', 'Wasm KiB', 'Total KiB', 'Ready MiB', '1k MiB', 'Cleared MiB', 'DOM Δ']
  const description = [
    env.rounds + ' samples per operation and implementation after ' + env.warmup + ' warmup rounds. Production bundles ran serially in separate pages in headless Chrome ' + env.chrome + ' at ' + env.viewport.width + ' × ' + env.viewport.height + '. The starting framework rotated each round.',
    'Timings start immediately before a DOM click and end at the last main-thread Paint event in the two-frame measurement window. ' + (prepaint ? prepaint + ' samples used PrePaint because no Paint event was recorded.' : 'Every sample had a Paint event.') + ' This covers browser rendering through painting, excluding compositor presentation and physical input delay.',
    'Scripting approximates the union of main-thread dispatch, callback, timer and microtask trace intervals. It includes JS and Wasm together. The same trace categories were enabled for every timed implementation. Tracing adds overhead.',
    'React, Preact compatibility mode and Rebit React use identical memoized TSX. The signal versions share a second implementation. SolidJS uses its JSX compiler. Counters use a parent array with memoized children in the React workload and independent signals in the reactive workloads. The derived test fans one value out to 1,000 outputs.',
    'Compiled React TSX and Compiled Signals are Rebit with the optional template transform enabled. Compare each to the corresponding Rebit build in this run. All four use the same Wasm binary. The original React build uses the standard React JSX transform.',
    'Cold first contentful paint (FCP) uses a fresh browser context with the HTTP cache disabled on localhost, including Wasm initialization. Asset sizes are gzip-compressed app bundles excluding HTML. Heap figures come from one separate forced-GC snapshot per phase via Runtime.getHeapUsage. They omit native DOM and other process memory and do not isolate WasmGC allocations.',
    'DOM Δ is the change in Chrome’s DOM node count between the initial page and the cleared table after forced GC. Small increases can include lazily constructed template prototypes.',
    'This local suite is independent of the official js-framework-benchmark. Results compare complete applications. Small differences can be noise, and the measurements cannot isolate the effect of WasmGC.',
  ]
  const versions = 'React ' + env.packages.react + ' · Preact ' + env.packages.preact + ' · @preact/signals ' + env.packages['@preact/signals'] + ' · SolidJS ' + env.packages['solid-js'] + ' · ' + env.moon.split('\n')[1].split(' (')[0]
  const section = (metric, stat) => table(['Workload',...Object.values(names)], jobs.map(job =>
    [workloads[job], ...ids.map(id => ms(metrics[id][job][metric][stat]))]))
  const ratios = table(['Workload',...ids.slice(1).map(id => names[id])], jobs.map(job =>
    [workloads[job], ...ids.slice(1).map(id => (metrics.react[job].ms.median / metrics[id][job].ms.median).toFixed(2)+'×')]))
  const change = (a,b) => {
    const delta = 100 * (b/a - 1)
    return (delta > 0 ? '+' : '') + delta.toFixed(1) + '%'
  }
  const impact = table(['Workload','React TSX paint','React TSX script','Signals paint','Signals script'],
    jobs.map(job => [workloads[job], ...pairs.flatMap(([before,after]) =>
      ['ms','script'].map(metric => change(metrics[before][job][metric].median, metrics[after][job][metric].median)))]))
  const solid = table(['Workload','React TSX paint','React TSX script','React TSX wins','Signals paint','Signals script','Signals wins'],
    jobs.map(job => [workloads[job], ...pairs.flatMap(([,id]) => [
      ...['ms','script'].map(metric => change(metrics.solid[job][metric].median, metrics[id][job][metric].median)),
      results[id].samples.filter((s,i) => s[job].ms < results.solid.samples[i][job].ms).length + '/' + env.rounds,
    ])]))
  const counter = ids.every(id => results[id].samples.every(s => Number.isFinite(s.one.gc))) &&
    table(['Build','Median script (ms)','p95 script (ms)','Rounds with GC','Median through paint (ms)'],
      ids.map(id => [names[id], ms(metrics[id].one.script.median), ms(metrics[id].one.script.p95),
        results[id].samples.filter(s => s.one.gc > 0).length + '/' + env.rounds, ms(metrics[id].one.ms.median)]))
  const audit = await readFile(dir+'/host-calls.json', 'utf8').then(JSON.parse).catch(e => {
    if (e.code !== 'ENOENT') throw e
  })
  const imports = []
  if (audit) {
    for (const id of pairs.flat()) {
      const probe = audit.counts[id]
      if (!probe.assets.every(a => results[id].assets.some(b => a.sha256 === b.sha256)))
        throw Error('Stale host call counts for ' + id)
      imports.push([names[id], probe.mount.total, probe.mount.clones ?? probe.mount.imports.cloneTemplate ?? 0, probe.update.total, probe.one?.total ?? '—'])
    }
  }
  const auditHeader = ['Rebit build', 'Mount 10,000', 'Template clones on mount', 'Update 1,000', 'Single counter']
  const markdown = [
    '# Rebit compiler benchmarks', env.date.slice(0,10) + ' · ' + env.cpu + ' · ' + env.os, versions,
    '## Effect of the Rebit compiler',
    'Change in median time with templates enabled, measured against the corresponding uncompiled Rebit build in the same run. Negative values mean less time. Small changes can be noise.',
    impact,
    '## Compiled Rebit vs SolidJS',
    'Change in median time relative to SolidJS in the same run. Negative values mean Rebit took less time. Wins count rounds when Rebit reached paint sooner than SolidJS. The React TSX and signal applications use different state models.',
    solid,
    ...(counter ? ['## Single counter in a grid of 10,000', counter,
      'The GC column counts rounds with a main-thread MinorGC or MajorGC interval between the click and the end of paint. Those events can overlap scripting. The raw samples store their combined duration in milliseconds as `gc`.'] : []),
    '## Median time through paint (ms)', section('ms','median'),
    '## Relative speed vs React', 'React median divided by each median. Above 1× means faster than React.', ratios,
    '## p95 time through paint (ms)', section('ms','p95'),
    '## Median scripting (ms)', section('script','median'),
    '## p95 scripting (ms)', section('script','p95'),
    '## Startup, transfer and retained heap', table(header, footprint),
    ...(audit ? ['## Wasm-to-host calls', 'Separate untimed run of the same bundles. ' + audit.scope,
      table(auditHeader, imports), '[Counts by import](./host-calls.json)'] : []),
    '## Method', ...description, '[Interactive dashboard](./index.html) · [Raw samples](./raw.json)',
  ].join('\n\n')
  await writeFile(dir+'/README.md', markdown+'\n')
  const template = await readFile(new URL('./dashboard.html', import.meta.url), 'utf8')
  const data = { names, pairs, imports, auditHeader, scope: audit?.scope, workloads, metrics, footprint, header, description, versions, env }
  await writeFile(dir+'/index.html', template.replace('/*RESULTS*/', () => JSON.stringify(data).replaceAll('<','\\u003c')))
  console.log('Report written to '+dir+'/index.html')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await report(process.argv[2])
