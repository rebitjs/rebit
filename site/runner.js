import { exercise, workloads } from '../scripts/workloads.mjs'
import { rotation } from '../scripts/rotation.mjs'
import summary from '../results/overview/summary.json'

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
export const passes = {
  fast: { rounds: 3, warmup: 1 },
  full: { rounds: 5, warmup: 2 },
}

function median(numbers) {
  numbers.sort((a,b) => a-b)
  return (numbers[(numbers.length-1)>>1] + numbers[numbers.length>>1]) / 2
}

function summarize(samples, fast) {
  const values = {}
  for (const metric of fast ? ['script'] : ['script','frame']) {
    const times = values[metric] = {}
    const keys = Object.keys(workloads)
    times.overall = median(samples.map(sample => keys.reduce((sum,key) => sum + sample[key][metric], 0)))
    for (const key of keys) times[key] = median(samples.map(sample => sample[key][metric]))
  }
  return values
}

// Keep one frame per build across rounds. Only the active frame is visible.
async function openFrame(host, id, signal) {
  signal.throwIfAborted()
  const name = summary.builds[id].name
  const el = document.createElement('iframe')
  el.title = name+' benchmark'
  el.width = 1280
  el.height = 800
  el.hidden = true
  el.src = new URL('./runners/'+id+'.html', document.baseURI).href
  let loaded = false
  el.addEventListener('load', () => { loaded = true }, { once: true })
  host.append(el)
  const start = performance.now()
  for (;;) {
    signal.throwIfAborted()
    if (!el.isConnected) throw Error('Benchmark frame closed before '+name+' was ready.')
    const app = el.contentDocument?.querySelector('[data-benchmark]')
    if (app?.querySelector('#create')) return el
    if (loaded && !app) throw Error('Could not load the '+name+' benchmark page.')
    if (performance.now() - start > 30000) throw Error('Timed out starting '+name+'.')
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

export async function runBenchmarks(host, ids, fast, signal, progress) {
  const { rounds, warmup } = fast ? passes.fast : passes.full
  const samples = Object.fromEntries(ids.map(id => [id,[]]))
  const total = (warmup + rounds) * ids.length
  let done = 0
  try {
    const frames = Object.fromEntries(await Promise.all(
      ids.map(async id => [id, await openFrame(host, id, signal)])
    ))
    for (let round = -warmup; round < rounds; round++) {
      for (const id of rotation(ids, round)) {
        signal.throwIfAborted()
        const el = frames[id]
        el.hidden = false
        progress({ id, round, rounds, done, total })
        await frame()
        await frame()
        const sample = await exercise({ fast, local: true, root: el.contentDocument, signal })
        if (round >= 0) samples[id].push(sample)
        el.hidden = true
        done++
      }
    }
    signal.throwIfAborted()
    const builds = Object.fromEntries(ids.map(id => [id,summarize(samples[id],fast)]))
    return { fast, rounds, warmup, builds, samples }
  } finally {
    host.replaceChildren()
  }
}
