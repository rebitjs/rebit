import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { workloads } from './workloads.mjs'

const names = { rebit: 'Rebit Signals', jsx: 'Rebit JSX', solid: 'SolidJS', preact: 'Preact Signals',
  compiler: 'React Compiler', react: 'React', compat: 'Preact Compat', vue: 'Vue', svelte: 'Svelte',
  previous: 'Previous Rebit Signals' }
const metrics = { script: 'Scripting', ms: 'Through paint', layout: 'Style and layout',
  style: 'Style recalculation', geometry: 'Layout only', draw: 'Pre-paint and paint' }
const jobs = Object.keys(workloads)
// Fixed before this round of optimization. Keep the cohort stable across
// reruns, even when the ordering changes. See results/overview-before-seven.
const focus = ['create','replace','swap','update','append','one','bulk']
// Four table actions still behind SolidJS within that group in overview-before-four.
export const rows = ['create','replace','update','append']
export const pair = ['replace','append']
const median = values => {
  const sorted = [...values].sort((a,b) => a-b)
  return (sorted[Math.floor((values.length-1)/2)] + sorted[Math.floor(values.length/2)]) / 2
}

// One observation per action rather than weighting long layouts more heavily.
export function clockStats(samples, keys) {
  const values = samples.flatMap(sample => keys.map(k=>sample[k].meanGHz)).filter(Number.isFinite)
  if (!values.length) return null
  const mean = values.reduce((a,b)=>a+b,0)/values.length
  const variance = values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length
  return { observations: values.length, meanGHz: mean, cvPercent: 100*Math.sqrt(variance)/mean }
}

const sessionKeys = ['chrome','cpu','viewport','stable','cooldownMs','settleMs']
function checkSession(overview, check) {
  const {environment, results} = check
  for (const key of sessionKeys)
    assert.deepEqual(environment[key],overview.environment[key],'Check environment mismatch for '+key)
  for (const id of ['rebit','solid']) {
    assert.deepEqual(results[id].assets,overview.results[id].assets,'Check bundle mismatch for '+id)
    assert.equal(results[id].samples.length,environment.rounds)
  }
  const actions = {}
  for (const key of pair) {
    const times = id => results[id].samples.map(sample=>sample[key].ms)
    const a = times('rebit'), b = times('solid')
    assert.ok([...a,...b].every(v=>Number.isFinite(v) && v>0))
    actions[key] = { rebit: median(a), solid: median(b), wins: a.filter((v,i)=>v < b[i]).length }
  }
  return { rounds: environment.rounds, actions }
}

export function summarize({ environment, results }, confirmation, standalone) {
  const builds = {}
  // The first entry in each group is the Rebit build for paired comparisons.
  const groups = { useState: ['jsx',...(results.react ? ['react'] : []),'compiler'], signals: ['rebit','solid','preact'] }
  if (results.compat) groups.useState.push('compat')
  if (results.vue) groups.signals.push('vue')
  if (results.svelte) groups.signals.push('svelte')
  const runs = [...groups.useState,...groups.signals]
  if (results.previous) runs.push('previous')
  function aggregate(samples, keys, metric, reference) {
    const totals = samples.map(sample => keys.reduce((sum, key) => sum + sample[key][metric], 0))
    if (!totals.every(value => Number.isFinite(value) && value > 0)) throw Error('Invalid timings for '+metric)
    const result = { overall: median(totals) }
    if (reference) {
      const differences = totals.map((time,i) =>
        keys.reduce((sum,key) => sum + reference[i][key][metric],0) - time)
      result.rebitWins = differences.filter(delta => delta < 0).length
      result.pairedDelta = median(differences)
    }
    return result
  }
  for (const id of runs) {
    const { assets, samples, startup } = results[id]
    if (samples.length !== environment.rounds) throw Error('Incomplete build ' + id)
    const gzip = assets.reduce((n, file) => n + file.gzip, 0)
    const build = builds[id] = { name: names[id], gzip }
    if (startup) {
      assert.equal(startup.length, environment.rounds)
      assert.ok(startup.every(value => Number.isFinite(value) && value > 0))
      build.startup = { overall: median(startup) }
    }
    const [baseline] = groups.useState.includes(id) ? groups.useState : groups.signals
    const reference = environment.isolated || id === baseline ? null : results[baseline].samples
    if (environment.stable) build.clock = clockStats(samples,pair)
    if (!environment.fast) build.paintRounds = Object.fromEntries(pair.map(k=>[k,samples.map(s=>s[k].ms)]))
    for (const metric of environment.fast ? ['script'] : Object.keys(metrics)) {
      const times = build[metric] = aggregate(samples,jobs,metric,reference)
      times.focus = aggregate(samples,focus,metric,reference)
      times.rows = aggregate(samples,rows,metric,reference)
      times.pair = aggregate(samples,pair,metric,reference)
      for (const key of jobs) times[key] = median(samples.map(sample => sample[key][metric]))
    }
  }
  // Only the report includes the optional previous renderer as a control.
  const { previous, ...current } = builds
  // Keep the independent two-build totals separate. A previous run, a
  // different bundle or different pacing cannot validate this comparison.
  const hashes = build => build.assets.map(asset => asset.sha256).sort()
  const ids = ['rebit','solid']
  let headToHead
  if (standalone && standalone.environment.date >= environment.date &&
      sessionKeys.every(key => isDeepStrictEqual(standalone.environment[key],environment[key])) &&
      ids.every(id => isDeepStrictEqual(hashes(standalone.results[id]),hashes(results[id])))) {
    const { rounds } = standalone.environment
    headToHead = { rounds }
    for (const id of ids) {
      const { samples } = standalone.results[id]
      assert.equal(samples.length, rounds)
      headToHead[id] = aggregate(samples,jobs,'ms').overall
    }
  }
  return { environment, builds: current, groups, workloads, focus, rows, pair, ...(previous && { previous }),
    ...(headToHead && { headToHead }),
    ...(confirmation && { confirmation: checkSession({environment,results},confirmation) }) }
}

function markdown({ environment, builds, groups, workloads, previous, confirmation, headToHead }) {
  const versions = environment.versions
  const mode = environment.stable ? ' --stable' : ' --no-stable'
  const rest = environment.cooldownMs
  const lines = [
    '# Rebit benchmark overview',
    '',
    'Open the landing page at `/#benchmarks` with `bun run dev:compiled`. [Raw samples](./raw.json) · [Chart data](./summary.json)',
    '',
    environment.date.slice(0,10)+' · '+(environment.headed === false ? 'Headless Chrome ' :
      environment.headed ? 'Headed Chrome ' : 'Chrome ')+environment.chrome+' · '+environment.cpu+
      ' · '+environment.viewport.width+' × '+environment.viewport.height,
    '',
    '## Median time across all actions',
    '',
    '| API | Build | Scripting (ms) | Through paint (ms) | App JS + Wasm (gzip kB) |',
    '| --- | --- | ---: | ---: | ---: |',
  ]
  const sorted = []
  const labels = { useState: 'useState', signals: 'Signals and reactivity' }
  for (const [api,ids] of Object.entries(groups)) {
    const entries = ids.map(id=>builds[id]).sort((a,b) => a.script.overall-b.script.overall)
    sorted.push(...entries)
    for (const b of entries)
      lines.push('| '+[labels[api],b.name,b.script.overall.toFixed(2),b.ms.overall.toFixed(2),(b.gzip/1000).toFixed(2)].join(' | ')+' |')
  }
  lines.push('',
    (environment.isolated ? 'Each build runs in a fresh Chrome session. The app clears its state between passes. ' :
      'The runner rotates build order. ')+environment.warmup+
    (environment.warmup === 1 ? ' warm-up and ' : ' warm-ups and ')+environment.rounds+
    ' measured passes per build. '+(environment.settleMs ? 'Each tab gets '+environment.settleMs+' ms to settle before tracing. ' : '')+
    (environment.stable ? 'After validation, all tabs pause for '+rest.replace+' ms before replacement, '+
      rest.update+' ms before update and '+rest.append+' ms before append. These pauses fall outside the timed intervals. '+
      'Raw samples include mean reported GHz across logical CPUs during layout where available. Timings are unadjusted. ' : '')+
    'Each overall time is the median of per-pass sums across all twelve actions. Long list operations carry more weight. Setup and DOM validation are excluded.',
    '',
    'Scripting estimates the union of main-thread callback intervals, including JS and Wasm. Through paint measures elapsed time from a synthetic click to the last main-thread paint, falling back to pre-paint when needed. It excludes display latency. Size sums the gzipped JS and Wasm assets of the whole benchmark app. This comparison describes one machine and browser.',
    '',
    (builds.react ? 'React '+versions.react+', ' : '')+'React Compiler '+versions['babel-plugin-react-compiler']+
      (builds.compat ? ', Preact Compat '+versions.preact : '')+' and Rebit JSX use the [same useState components](../../bench/react.tsx). The compiler runtime was present in the production bundle. The compiler reported '+
      environment.compiled.map(x=>x.memoSlots+' memo slots for '+x.name).join(', ')+'.',
    '',
    'Both Rebit builds compile JSX and delegate clicks.'+
      (builds.react ? ' ' : ' Both enable automatic memoization. The useState source runs without manual memo wrappers. ')+
      '[Rebit Signals](../../bench/hybrid.tsx) uses direct cells and keyed mapping. Preact '+versions.preact+' uses Signals '+versions['@preact/signals']+'. SolidJS '+versions['solid-js']+' uses its native compiler, signals and For.'+
      (builds.vue ? ' [Vue '+versions.vue+'](../../bench/vue/App.vue) uses keyed components, refs, shallow reactive rows and computed values.' : '')+
      (builds.svelte ? ' [Svelte '+versions.svelte+'](../../bench/svelte/App.svelte) uses keyed each blocks, state and derived runes.' : ''),
    '',
    'Run `bun run bench:overview'+mode+(environment.headed ? ' --headed' : '')+
      (environment.isolated ? ' --passes ' : ' --rounds ')+environment.rounds+' --warmup '+environment.warmup+
      '` to refresh these measurements, then `bun run test:overview-parity` to replay the same bundles in Chrome and compare rendered output.',
    '',
    environment.isolated ? '## Median comparisons' : '## Paired results',
    '',
    environment.isolated ? 'Each comparison uses the medians from independent Chrome sessions.' :
      'Paired change is the median of the Rebit time minus the other build’s time within each round of the same group. Negative values favor Rebit. Wins count rounds with a smaller Rebit total.',
  )
  const comparisonColumns = environment.isolated ? '' : ' Paired change (ms) | Wins |'
  const comparisonAlignment = environment.isolated ? '' : ' ---: | ---: |'
  const paired = metric => environment.isolated ? [] :
    [metric.pairedDelta.toFixed(2), metric.rebitWins+'/'+environment.rounds]
  for (const [api,[baseline,...others]] of Object.entries(groups)) {
    const current = builds[baseline]
    lines.push('', '### '+labels[api], '',
      '| Build | Metric | '+current.name+' (ms) | Other (ms) |'+comparisonColumns,
      '| --- | --- | ---: | ---: |'+comparisonAlignment)
    for (const id of others) {
      for (const key of ['script','ms']) {
        const metric = builds[id][key]
        lines.push('| '+[builds[id].name, metrics[key], current[key].overall.toFixed(2), metric.overall.toFixed(2),
          ...paired(metric)].join(' | ')+' |')
      }
    }
  }
  lines.push('',
    '## Rebit Signals and SolidJS',
    '',
    'Each row shows medians of round totals. Phase medians can overlap and should be read separately.',
    '',
    '| Metric | Rebit (ms) | SolidJS (ms) |'+comparisonColumns,
    '| --- | ---: | ---: |'+comparisonAlignment,
  )
  function compare(reference) {
    for (const [key,label] of Object.entries(metrics)) {
      const metric = reference[key]
      lines.push('| '+[label, builds.rebit[key].overall.toFixed(2), metric.overall.toFixed(2),
        ...paired(metric)].join(' | ')+' |')
    }
  }
  compare(builds.solid)
  if (previous) {
    lines.push('', '## Rebit Signals before and after', '',
      'An extra tab ran the previous production bundle in the same rotation. The runner verified both asset hashes against the saved measurements before rebuilding. Use `bun run bench:overview --compare-previous'+mode+
        (environment.settleMs ? ' --settle-ms '+environment.settleMs : '')+'` to compare with the last local run.', '',
      '| Metric | Current (ms) | Previous (ms) | Paired change (ms) | Wins |',
      '| --- | ---: | ---: | ---: | ---: |')
    compare(previous)
  }
  const trio = [builds.rebit, ...(previous ? [previous] : []), builds.solid]
  function subset(key, group, title, description) {
    lines.push('', '## '+title, '', description+
      ' The subtotal is the median of the per-round sum for just these actions.', '',
      '| Through paint (ms) | '+trio.map(b=>b.name).join(' | ')+' |',
      '| --- |'+' ---: |'.repeat(trio.length))
    for (const job of group)
      lines.push('| '+workloads[job]+' | '+trio.map(b=>b.ms[job].toFixed(2)).join(' | ')+' |')
    lines.push('| Subtotal | '+trio.map(b=>b.ms[key].overall.toFixed(2)).join(' | ')+' |', '')
    for (const b of trio.slice(1)) {
      const { pairedDelta, rebitWins } = b.ms[key]
      if (pairedDelta === undefined) continue
      const name = b === previous ? 'the previous Rebit bundle' : b.name
      lines.push('Rebit Signals finished sooner than '+name+' in '+rebitWins+' of '+
        environment.rounds+' rounds. The paired median difference was '+pairedDelta.toFixed(2)+' ms.')
    }
  }
  subset('pair',pair,'Replace and append',
    'SolidJS led through paint on these two of the four table actions in the [previous run](../overview-before-two/README.md).')
  if (environment.stable && trio.every(b=>b.clock)) {
    lines.push('', 'Reported CPU frequency during layout for these two actions, averaged across logical CPUs. Each action in each round contributes one observation. CV is population standard deviation divided by the mean.', '',
      '| Build | Observations | Mean GHz | CV |','| --- | ---: | ---: | ---: |')
    for (const {name,clock} of trio)
      lines.push('| '+[name,clock.observations,clock.meanGHz.toFixed(3),clock.cvPercent.toFixed(1)+'%'].join(' | ')+' |')
  }
  if (confirmation) {
    lines.push('', '### Independent two-tab check', '',
      'A [fresh Chrome session](./confirmation.json) ran the same twelve actions with only Rebit Signals and SolidJS. These samples are separate from the rankings above.', '',
      '| Through paint | Rebit (ms) | SolidJS (ms) | Rebit wins |','| --- | ---: | ---: | ---: |')
    for (const [key,action] of Object.entries(confirmation.actions))
      lines.push('| '+[workloads[key],action.rebit.toFixed(2),action.solid.toFixed(2),action.wins+'/'+confirmation.rounds].join(' | ')+' |')
  }
  if (headToHead) lines.push('', 'The [standalone comparison](../solid/raw.json) ran the same bundles in two tabs for '+
    headToHead.rounds+' rounds. Median totals through paint across all 12 actions were '+
    headToHead.rebit.toFixed(2)+' ms for Rebit Signals and '+headToHead.solid.toFixed(2)+' ms for SolidJS.')
  subset('rows',rows,'Four table actions',
    'These four still favored SolidJS among the seven in the [preceding run](../overview-before-four/README.md).')
  subset('focus',focus,'Seven workloads revisited',
    'These seven workloads had higher Rebit Signals medians through paint in the [original run](../overview-before-seven/README.md).')
  for (const [metric,title] of Object.entries(metrics)) {
    lines.push('', '## '+title+' by action (ms)', '',
      '| Action | '+sorted.map(b=>b.name).join(' | ')+' |',
      '| --- |'+' ---: |'.repeat(sorted.length))
    for (const [job,label] of Object.entries(workloads))
      lines.push('| '+label+' | '+sorted.map(b=>b[metric][job].toFixed(3)).join(' | ')+' |')
  }
  return lines.join('\n')+'\n'
}

export async function reportOverview(dir = 'results/overview') {
  async function optional(file) {
    try { return JSON.parse(await readFile(dir+'/'+file,'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const summary = summarize(JSON.parse(await readFile(dir+'/raw.json', 'utf8')),
    await optional('confirmation.json'), await optional('../solid/raw.json'))
  await writeFile(dir+'/summary.json', JSON.stringify(summary, null, 2)+'\n')
  await writeFile(dir+'/README.md', markdown(summary))
  for (const build of Object.values(summary.builds)) console.log(build.name,
    'scripting', build.script.overall.toFixed(2), 'through paint', build.ms.overall.toFixed(2), 'gzip', build.gzip)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await reportOverview()
