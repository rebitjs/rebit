import { workloads, exercise } from './workloads.mjs'

export async function measure(page, session, run = exercise, jobs = Object.keys(workloads), recordLayouts, options) {
  const events = []
  const receive = ({ value }) => {
    for (const e of value) {
      if (e.cat.includes('user_timing') || ['Paint','PrePaint','Layout','UpdateLayoutTree','EventDispatch','FunctionCall','RunMicrotasks','FireAnimationFrame','TimerFire','MinorGC','MajorGC'].includes(e.name)) events.push(e)
    }
  }
  session.on('Tracing.dataCollected', receive)
  await session.send('Tracing.start', {
    categories: 'devtools.timeline,blink.user_timing,v8.execute',
    transferMode: 'ReportEvents',
  })
  try {
    await page.evaluate(run, options)
  } finally {
    const complete = new Promise(resolve => session.once('Tracing.tracingComplete', resolve))
    await session.send('Tracing.end')
    await complete
    session.off('Tracing.dataCollected', receive)
  }
  return traceSamples(events, jobs, recordLayouts)
}

export function traceSamples(events, jobs, recordLayouts) {
  const sample = {}
  for (const id of jobs) {
    const begin = events.find(e => e.name === 'start-' + id)
    const end = events.find(e => e.name === 'end-' + id)
    if (!begin || !end) throw Error('Missing trace markers for ' + id)
    // The animation-frame promise resumes inside RunMicrotasks. That interval
    // can start before our mark and contain a renderer's entire queued update.
    // Include overlapping intervals, then clip to the mark in duration().
    const during = events.filter(e => e.pid === begin.pid && e.tid === begin.tid &&
      e.dur && e.ts + e.dur > begin.ts && e.ts < end.ts)
    const paint = during.filter(e => e.name === 'Paint')
    const draw = paint.length ? paint : during.filter(e => e.name === 'PrePaint')
    if (!draw.length) throw Error('Missing rendering event for ' + id)
    const finish = Math.max(...draw.map(e => e.ts + e.dur))
    // Union the main thread scripting intervals to avoid counting nested
    // callbacks twice. This is diagnostic, not engine-specific CPU accounting.
    during.sort((a,b) => a.ts - b.ts)
    function duration(names) {
      let total = 0, cursor = begin.ts
      for (const e of during) {
        if (e.ts >= finish) break
        if (!names.includes(e.name)) continue
        const to = Math.min(e.ts + e.dur, finish)
        total += Math.max(0, to - Math.max(cursor, e.ts))
        cursor = Math.max(cursor, to)
      }
      return total/1000
    }
    // Forced layout and GC can occur inside a callback. Each duration
    // is diagnostic and may overlap the others.
    const renderEvents = during.filter(e => e.ts < finish)
    const styled = renderEvents.filter(e => e.name === 'UpdateLayoutTree')
    const layouts = renderEvents.filter(e => e.name === 'Layout')
    recordLayouts?.(id, layouts)
    sample[id] = {
      ms: (finish - begin.ts)/1000,
      script: duration(['EventDispatch','FunctionCall','RunMicrotasks','TimerFire']),
      gc: duration(['MinorGC','MajorGC']),
      layout: duration(['UpdateLayoutTree','Layout']),
      draw: duration(['PrePaint','Paint']),
      style: duration(['UpdateLayoutTree']),
      geometry: duration(['Layout']),
      // Chrome reports renderer thread CPU time separately from wall time.
      // Keep missing clock data explicit on platforms without thread ticks.
      geometryCpu: layouts.every(e => Number.isFinite(e.tdur))
        ? layouts.reduce((sum,e) => sum + e.tdur,0)/1000 : null,
      layoutPasses: layouts.length,
      prePaint: duration(['PrePaint']),
      paintTime: duration(['Paint']),
      paint: !!paint.length,
      styledElements: styled.reduce((n,e) => n + (e.args?.elementCount ?? 0), 0),
      dirtyObjects: layouts.reduce((n,e) => n + (e.args?.beginData?.dirtyObjects ?? 0), 0),
    }
  }
  return sample
}
