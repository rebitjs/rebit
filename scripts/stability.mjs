import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { exercise } from './workloads.mjs'
import { measure } from './trace.mjs'

export { rotation } from './rotation.mjs'

// Linux Chrome trace timestamps and hrtime use the same monotonic clock.
// Read-only machine averages, never used to adjust timings or drop a round.
export function cpuMonitor() {
  const files = [], samples = []
  const buffer = Buffer.alloc(32)
  let timer
  function stop() {
    clearInterval(timer)
    while (files.length) closeSync(files.pop())
  }
  function tick() {
    try {
      const ts = Number(process.hrtime.bigint()/1000n)
      let total = 0
      for (const file of files) {
        const bytes = readSync(file,buffer,0,buffer.length,0)
        total += Number(buffer.toString('ascii',0,bytes))
      }
      if (total > 0) samples.push([ts,total / files.length])
    } catch { stop() }
  }
  if (process.platform === 'linux') {
    try {
      const base = '/sys/devices/system/cpu/'
      for (const cpu of readdirSync(base))
        if (/^cpu\d+$/.test(cpu)) files.push(openSync(base+cpu+'/cpufreq/scaling_cur_freq','r'))
      if (files.length) timer = setInterval(tick,12)
    } catch { stop() }
  }
  return { samples, stop }
}

export function layoutClock(layouts, samples) {
  let sum = 0, ticks = 0
  for (const [ts,khz] of samples) {
    if (layouts.some(e => ts >= e.ts && ts < e.ts + e.dur)) {
      sum += khz
      ticks++
    }
  }
  return { meanGHz: ticks ? sum / ticks / 1e6 : null, ticks }
}

export function schedule(stable, settle = stable ? 1200 : 0) {
  const settleMs = Number(settle)
  if (!Number.isSafeInteger(settleMs) || settleMs < 0) throw Error('Expected nonnegative --settle-ms')
  const cooldownMs = stable ? {replace:850, update:850, append:850} : {}
  return { stable: !!stable, settleMs, cooldownMs, rotation: [] }
}

export async function runTab({page, session}, {stable, settleMs, cooldownMs, fast}, warmup) {
  await page.bringToFront()
  if (settleMs) await pause(settleMs)
  if (warmup || fast) return page.evaluate(exercise, {fast, cooldownMs})
  if (!stable) return measure(page,session)
  const monitor = cpuMonitor(), clocks = {}
  try {
    const sample = await measure(page,session,exercise,undefined,(key,events) => {
      clocks[key] = layoutClock(events,monitor.samples)
    },{cooldownMs})
    for (const key of Object.keys(sample)) Object.assign(sample[key],clocks[key])
    return sample
  } finally { monitor.stop() }
}
