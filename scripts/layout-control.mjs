import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpuMonitor, layoutClock } from './stability.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { measure } from './trace.mjs'
import { exercise } from './workloads.mjs'
import { rows } from './overview-report.mjs'

export function layoutSample(sample, intervals, clocks) {
  return Object.fromEntries(rows.map(key => {
    const { ms, script, geometry, styledElements, dirtyObjects } = sample[key]
    const layouts = intervals[key]
    const clock = layoutClock(layouts,clocks)
    const threadMs = layouts.every(e=>Number.isFinite(e.tdur))
      ? layouts.reduce((sum,e)=>sum+e.tdur,0)/1000 : null
    return [key,{ ms, script, geometry, threadMs, ...clock,
      passes: layouts.length, styledElements, dirtyObjects }]
  }))
}

export const description = 'Same Rebit assets in two independent tabs alongside SolidJS. Each tab runs all twelve actions. These samples cover the four table actions. Geometry is elapsed Layout time in ms. Thread time is the CPU duration Chrome reports for those same events. Clock readings are the mean reported frequency across logical CPUs sampled about every 12 ms during Layout. They do not measure renderer cycles.'

async function replay() {
  const { results, environment } = JSON.parse(await readFile('results/overview/raw.json','utf8'))
  const { viewport, cpu } = environment
  const order = ['rebit','duplicate','solid']
  if (results.previous) order.push('previous')
  const rounds = 12, warmup = 2, settleMs = 750
  const data = {}
  const browser = await launch(), server = await serve()
  const run = { description, environment: { date: new Date().toISOString(), chrome: browser.version(),
    cpu, viewport, rounds, warmup, settleMs, order, rotation: [] }, results: data }
  const tabs = {}, errors = []
  try {
    for (const id of order) {
      const dir = id === 'duplicate' ? 'rebit' : id
      const { assets } = results[dir]
      for (const asset of assets) {
        const bytes = await readFile('.bench/overview/'+dir+'/assets/'+asset.name)
        assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256,'Run a matching overview first')
      }
      const page = await browser.newPage({ viewport })
      page.on('pageerror',error=>errors.push(error))
      await page.goto(server.base+'/overview/'+dir+'/')
      await page.waitForSelector('#create')
      tabs[id] = { page, session: await page.context().newCDPSession(page) }
      data[id] = { assets, samples: [] }
    }
    for (let i=-warmup; i<rounds; i++) {
      // With the fourth tab, use a balanced Latin square. Each build follows
      // each of the others once per four rounds, within round boundaries.
      const start = (i%order.length+order.length)%order.length
      const cycle = order.length === 4 ? [0,1,3,2] : Math.floor(i/3)%2 ? [2,1,0] : [0,1,2]
      const sequence = cycle.map(index=>order[(start+index)%order.length])
      if (i>=0) run.environment.rotation.push(sequence)
      for (const id of sequence) {
        const { page, session } = tabs[id]
        await page.bringToFront()
        await pause(settleMs)
        if (i<0) await page.evaluate(exercise)
        else {
          const intervals = {}, monitor = cpuMonitor()
          try {
            const sample = await measure(page,session,exercise,rows,(key,events)=>{ intervals[key] = events })
            data[id].samples.push(layoutSample(sample,intervals,monitor.samples))
          } finally { monitor.stop() }
        }
        if (errors.length) throw errors[0]
      }
      console.log(i<0 ? 'Warmup '+(i+warmup+1) : 'Control round '+(i+1)+'/'+rounds)
    }
    await writeFile('results/layout-control.json',JSON.stringify(run,null,2)+'\n')
  } finally { await browser.close(); server.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await replay()
