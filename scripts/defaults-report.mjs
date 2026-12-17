import { readFile, writeFile } from 'node:fs/promises'
import { workloads } from './workloads.mjs'

const { environment, results } = JSON.parse(await readFile('results/defaults/raw.json','utf8'))
const { rounds, warmup, chrome, headed, cpu, versions } = environment
const browser = headed ? 'headed Chrome' : 'headless Chrome'
const names = { jsx: 'Rebit JSX', react: 'React', compiler: 'React Compiler' }
const builds = Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name }]))
const lines = [
  '# Default JSX comparison',
  '',
  `Run \`bun run bench:overview --defaults${headed ? ' --headed' : ''} --rounds ${rounds} --warmup ${warmup}\`. All three production builds use the same [components](../../bench/react.tsx) with both manual memo wrappers removed. Rebit uses the default Vite plugin with [automatic memoization](../../README.md#automatic-memoization) and native click listeners. The React Compiler build targets React 19.`,
  '',
  `${browser} ${chrome} · ${cpu} · React ${versions.react} · React Compiler ${versions['babel-plugin-react-compiler']} · ${warmup} warm-ups and ${rounds} measured rounds with rotating order. [Raw timings](./raw.json)`,
]
for (const metric of ['script','ms']) {
  for (const build of Object.values(builds)) build[metric] = {}
  lines.push('',metric === 'script' ? '## Scripting (ms)' : '## Through paint (ms)', '',
    '| Workload | React | React Compiler | Rebit JSX |','| --- | ---: | ---: | ---: |')
  for (const [key,label] of Object.entries({overall:'All 12 actions', ...workloads})) {
    const values = ['react','compiler','jsx'].map(id => {
      const times = results[id].samples.map(sample => key === 'overall'
        ? Object.keys(workloads).reduce((sum,k) => sum + sample[k][metric],0)
        : sample[key][metric]).sort((a,b)=>a-b)
      if (times.length !== rounds || !times.every(Number.isFinite)) throw Error('Incomplete ' + id)
      const median = (times[(rounds-1)>>1] + times[rounds>>1])/2
      builds[id][metric][key] = median
      return median.toFixed(2)
    })
    lines.push('| '+[label,...values].join(' | ')+' |')
  }
}
lines.push('', 'Each cell is a median. Totals sum all actions within each round before taking the median.')
await writeFile('results/defaults/README.md',lines.join('\n')+'\n')
await writeFile('results/defaults/summary.json', JSON.stringify({
  environment: { date: environment.date, rounds, warmup, chrome, headed: !!headed, cpu },
  builds, workloads,
}, null, 2) + '\n')
