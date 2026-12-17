import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { workloads } from './workloads.mjs'

function median(list) {
  const sorted = [...list].sort((a,b) => a-b)
  return (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2
}

export async function report(dir = 'results/solid') {
  const { environment: env, results } = JSON.parse(await readFile(dir+'/raw.json', 'utf8'))
  const { fast, rounds } = env
  const fmt = n => n.toFixed(n < 1 ? 3 : 2)
  const metrics = fast ? ['script'] : ['ms', 'script']
  const headings = { ms: 'Through paint', script: 'Scripting', layout: 'Style and layout', draw: 'PrePaint and Paint' }
  if (!fast && results.rebit.samples[0]?.create.layout !== undefined) metrics.push('layout', 'draw')
  const rows = Object.entries(workloads).map(([id, name]) => {
    const row = { id, name }
    for (const metric of metrics) {
      const [a,b] = ['rebit','solid'].map(build => results[build].samples.map(s => s[id][metric]))
      if ([a,b].some(list => list.length !== rounds || list.some(x => !Number.isFinite(x) || x < 0)))
        throw Error('Incomplete results for '+name)
      const rebit = median(a), solid = median(b)
      const delta = solid ? 100 * (rebit / solid - 1) : null
      row[metric] = { rebit, solid, delta, wins: a.filter((v,i) => v < b[i]).length }
    }
    return row
  })
  const title = 'Rebit vs SolidJS' + (fast ? ' · fast scripting check' : '')
  const info = 'Chrome '+env.chrome+' · SolidJS '+env.solid+' · '+env.cpu+' · '+env.date.slice(0,10)
  const method = [
    'Compiled Rebit Signals and SolidJS use production bundles in separate tabs. Each runs the full set of actions at '+env.viewport.width+' × '+env.viewport.height+'. The first tab alternates each round. The driver checks DOM values, row identity and ordering after each operation.',
    fast ? 'This quick diagnostic measures the click and its microtask with performance.now() before yielding to the browser. It skips frame waits, layout and paint. Use the traced comparison for user-visible timing.' :
      'Through paint measures the click through the last main-thread Paint in the frame window, with PrePaint as a fallback. Scripting measures the union of main-thread callback, dispatch, timer and microtask intervals in the same trace. It includes Wasm and JS. These durations can overlap GC.',
    'Each row compares median milliseconds. Negative change means Rebit took less time. Wins count paired rounds with a lower time for Rebit. Close results can change between runs.',
  ]
  if (env.stable) {
    const {replace,update,append} = env.cooldownMs
    method.push('Each tab settles for '+env.settleMs+' ms. Outside measured intervals, both builds pause for '+
      replace+' ms before replacement, '+update+' ms before update and '+append+
      ' ms before append. Raw samples include optional CPU frequency readings. All times are unadjusted.')
  }
  if (env.sessions) {
    method.push('This comparison pools all measured pairs from '+env.sessions.length+' separate Chrome sessions with identical bundle hashes. Each session warmed up independently. The reported duration includes all sessions.')
  }
  if (metrics.includes('layout')) {
    method.push('Style and layout covers UpdateLayoutTree and Layout. PrePaint and Paint covers main-thread drawing work. Each view merges nested intervals. These times can overlap scripting and exclude GPU work.')
  }
  const output = ['# '+title,info,env.warmup+' warmup '+(env.warmup === 1 ? 'round' : 'rounds')+' · '+rounds+' measured rounds · '+env.seconds+' s including bundling and Chrome startup']
  for (const metric of metrics) {
    const heading = headings[metric]
    const wins = rows.filter(r => r[metric].rebit < r[metric].solid).length
    const table = ['| Workload | Rebit ms | SolidJS ms | Change | Wins |','| :--- | ---: | ---: | ---: | ---: |']
    for (const row of rows) {
      const { rebit, solid, delta, wins } = row[metric]
      const change = delta == null ? '—' : (delta>0 ? '+' : '')+delta.toFixed(1)+'%'
      table.push('| '+[row.name,fmt(rebit),fmt(solid),change,wins+'/'+rounds].join(' | ')+' |')
    }
    const summary = heading+' · Rebit had the lower median in '+wins+'/'+rows.length+' workloads'
    console.log(summary+'\n'+table.slice(2).join('\n'))
    output.push('## '+summary,table.join('\n'))
  }
  output.push('## Method', ...method, '[Interactive dashboard](./index.html) · [Raw measurements](./raw.json)')
  await writeFile(dir+'/README.md',output.join('\n\n')+'\n')
  const html = await readFile(new URL('./solid-dashboard.html', import.meta.url), 'utf8')
  const data = JSON.stringify({ env, info, rows, method, headings }).replaceAll('<', '\\u003c')
  await writeFile(dir+'/index.html', html.replace('/*DATA*/', () => data))
  console.log(env.seconds+' seconds · '+dir+'/index.html')
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await report(process.argv[2])
