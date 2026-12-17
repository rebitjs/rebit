import summary from '../results/overview/summary.json'
import coldOverview from '../results/overview/cold-summary.json'
import rabbit from './rabbit.svg'
import { passes, runBenchmarks } from './runner.js'

const { environment, builds, workloads } = summary
const buildIds = environment.order.filter(id=>Object.hasOwn(builds,id))
const icons = { compiler: 'atom', compat: 'preact' }
const metrics = {
  script: 'Scripting', ms: 'Through paint', layout: 'Style and layout',
  style: 'Style only', geometry: 'Layout only', draw: 'Pre-paint and paint', frame: 'To next frame',
  startup: 'First contentful paint',
}
const byId = id => document.getElementById(id)
const format = n => n.toFixed(n < 1 ? 3 : 2)+' ms'

function chartRow(id) {
  const row = document.createElement('li')
  row.className = id
  const logo = id === 'jsx' || id === 'rebit' ? '<img alt="" src="'+rabbit+'">' :
    '<svg aria-hidden="true"><use href="#'+(icons[id] ?? id)+'"/></svg>'
  row.innerHTML = '<span>'+logo+builds[id].name+'</span><strong></strong><div class="track"><i></i></div>'
  return row
}

async function loadSizes() {
  const status = byId('size-status'), list = byId('size-chart')
  const buttons = document.querySelectorAll('#sizes .switch button')
  try {
    const response = await fetch(document.querySelector('#sizes a').href)
    if (!response.ok) throw Error(response.statusText)
    const { builds: sizes } = await response.json()
    function draw(metric) {
      for (const button of buttons) button.setAttribute('aria-pressed',String(button.value === metric))
      const bytes = id => sizes[id].js[metric] + (sizes[id].wasm?.[metric] ?? 0)
      const kb = value => (value / 1000).toFixed(2) + ' kB'
      const { js, wasm } = sizes.rebit
      byId('rebit-size').textContent = 'Rebit Signals includes ' + kb(js[metric]) +
        ' of JavaScript and a ' + kb(wasm[metric]) + ' MoonBit core compiled to WasmGC.'
      const order = [...buildIds].sort((a,b) => bytes(a) - bytes(b))
      const max = bytes(order.at(-1))
      list.replaceChildren(...order.map(id => {
        const row = chartRow(id)
        row.style.setProperty('--ratio', bytes(id) / max)
        row.querySelector('strong').textContent = kb(bytes(id))
        return row
      }))
    }
    for (const button of buttons) button.onclick = () => draw(button.value)
    draw('gzip')
    status.hidden = true
  } catch (error) {
    status.textContent = 'Could not load distribution sizes. Reload the page to try again.'
    console.warn(error)
  }
}

function mountChartTabs(filters) {
  const tabs = [byId('timing-tab'), byId('size-tab')]
  let sizes
  function select(current) {
    for (const tab of tabs) {
      const active = tab === current
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
      byId(tab.getAttribute('aria-controls')).hidden = !active
    }
    if (current === tabs[1]) sizes ??= loadSizes()
  }
  for (const tab of tabs) {
    tab.onclick = () => select(tab)
    tab.onkeydown = event => {
      let next
      if (event.key === 'Home') next = tabs[0]
      else if (event.key === 'End') next = tabs[1]
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = tabs.find(other => other !== tab)
      else return
      event.preventDefault()
      select(next)
      next.focus()
    }
  }
  if (filters.get('metric') === 'gzip') select(tabs[1])
  return () => select(tabs[0])
}

function makeChart({chart, ids}, reduced) {
  const panel = byId(chart), list = panel.querySelector('ol')
  const rows = {}
  list.replaceChildren()
  for (const id of ids) {
    rows[id] = chartRow(id)
    list.append(rows[id])
  }
  return value => {
    const order = [...ids].sort((a,b)=>value(a)-value(b))
    const max = value(order.at(-1))
    const before = ids.map(id=>rows[id].offsetTop)
    for (const id of order) {
      rows[id].style.setProperty('--ratio', max ? value(id)/max : 0)
      rows[id].querySelector('strong').textContent = format(value(id))
      list.append(rows[id])
    }
    if (!reduced.matches) ids.forEach((id,i)=>{
      const shift = before[i]-rows[id].offsetTop
      if (shift) rows[id].animate([{transform:'translateY('+shift+'px)'},{transform:'translateY(0)'}],
        {duration:340,easing:'ease-out'})
    })
    const comparison = panel.querySelector('.takeaway')
    comparison.replaceChildren()
    const rebit = ids[0]
    const peer = order.find(id=>id!==rebit)
    for (const id of new Set(ids.includes('compiler') ? [peer, 'compiler'] : [peer])) {
      const a = value(rebit), b = value(id)
      const [first,second] = a <= b ? [rebit,id] : [id,rebit]
      const faster = builds[first].name, slower = builds[second].name
      const line = document.createElement('span')
      const ratio = Math.max(a,b)/Math.min(a,b)
      if (!Number.isFinite(ratio)) {
        line.textContent = 'Timing too short to compare with '+builds[id].name+'.'
      } else if (ratio < 1.005) {
        line.textContent = faster+' and '+slower+' were about even.'
      } else {
        const amount = document.createElement('b')
        amount.textContent = ratio.toFixed(2)+'× faster'
        line.append(faster+' ',amount,' than '+slower+'.')
      }
      comparison.append(line)
    }
  }
}

export function mountBenchmarks(reduced) {
  for (const [mode, { warmup, rounds }] of Object.entries(passes)) {
    byId(mode + '-passes').textContent = warmup + (warmup === 1 ? ' warm-up' : ' warm-ups') + ' and ' + rounds + ' measured passes'
  }
  const {vue,svelte} = environment.versions
  if (vue && svelte)
    byId('reactivity').textContent = 'Signals, Vue '+vue+' refs and Svelte '+svelte+' runes.'
  const stateChart = makeChart({chart: 'state-chart', ids: summary.groups.useState}, reduced)
  const signalChart = makeChart({chart: 'signal-chart', ids: summary.groups.signals}, reduced)
  const filters = new URLSearchParams(location.search)
  const showTimings = mountChartTabs(filters)
  const source = byId('source'), metric = byId('metric'), workload = byId('workload')
  const download = byId('download')
  const runs = { published: summary, cold: coldOverview }
  workload.add(new Option('All 12 workloads','overall'))
  for (const [key,label] of Object.entries(workloads)) workload.add(new Option(label,key))
  if (Object.hasOwn(workloads,filters.get('workload'))) workload.value = filters.get('workload')
  let url
  function selectRun(requested = filters.get('metric')) {
    const run = runs[source.value]
    const cold = source.value === 'cold'
    const published = source.value === 'published' || cold
    const tracing = ['script','ms','layout','style','geometry','draw']
    const choices = cold ? ['startup',...tracing] : published ? tracing : run.fast ? ['script'] : ['script','frame']
    metric.replaceChildren()
    for (const key of choices) {
      const name = key === 'script' && !published ? 'Click + microtask' : metrics[key]
      metric.add(new Option(name,key))
    }
    if (published && choices.includes(requested)) metric.value = requested
    if (url) URL.revokeObjectURL(url)
    url = published ? null : URL.createObjectURL(new Blob([JSON.stringify(run,null,2)],{type:'application/json'}))
    download.href = url ?? './results/overview/'+(cold ? 'cold-raw.json' : 'raw.json')
    download.download = 'rebit-'+source.value+'.json'
    draw()
  }

  function draw() {
    const cold = source.value === 'cold'
    const published = source.value === 'published' || cold
    const key = metric.value
    const run = runs[source.value]
    workload.disabled = key === 'startup'
    const job = workload.disabled ? 'overall' : workload.value
    for (const chart of [stateChart, signalChart]) chart(id => run.builds[id][key][job])
    const rounds = published ? run.environment.rounds : run.rounds
    const browser = published ? (run.environment.headed ? 'Headed Chrome ' : 'Headless Chrome ') +
      run.environment.chrome.split('.')[0] : 'Your browser'
    byId('measure').textContent = browser+' · Median of '+rounds+(published && run.environment.isolated ? ' passes' : ' rounds')
    const note = byId('method')
    const check = byId('check')
    check.hidden = true
    if (published) {
      const detail = {
        ms: 'Through paint ends at Chrome’s last main-thread paint or pre-paint, before display latency.',
        script: 'Scripting covers JavaScript and Wasm callbacks in Chrome’s trace.',
        startup: 'First contentful paint measures the time from navigation until Chrome first paints the benchmark interface.',
      }
      const { width, height } = run.environment.viewport
      note.textContent = run.environment.date.slice(0,10)+' · '+width+' × '+height+' · '+run.environment.cpu+' · '+
        (cold ? 'Fresh browser context for each sample. ' : 'Measured after warm-up. ')+
        (detail[key] ?? 'Chrome’s rendering phases can overlap.')+
        (key !== 'startup' && job === 'overall' ? ' Totals sum all 12 actions per pass.' : '')
      if (!cold && summary.headToHead && key === 'ms' && job === 'overall') {
        const {rounds,rebit,solid} = summary.headToHead
        check.hidden = false
        check.textContent = 'In a separate '+rounds+'-round run with only these two builds, Rebit Signals took '+
          format(rebit)+' through paint and SolidJS took '+format(solid)+' across all 12 actions.'
      } else if (!cold && summary.confirmation && key === 'ms' && ['overall','replace','append'].includes(job)) {
        const {rounds,actions} = summary.confirmation
        check.hidden = false
        check.textContent = 'Separate two-tab check ('+rounds+' rounds), Rebit Signals vs SolidJS. '+
          'Replace '+format(actions.replace.rebit)+' vs '+format(actions.replace.solid)+
          ', append '+format(actions.append.rebit)+' vs '+format(actions.append.solid)+'. Results vary between runs.'
      }
    } else {
      note.textContent = 'Each build runs '+run.warmup+' warm-up '+(run.warmup === 1 ? 'pass' : 'passes')+
        ' and '+rounds+' measured passes with rotating build order. '+
        (key === 'frame' ? 'Frame timing includes the wait for the next refresh.' :
          'Each timing covers a click and one microtask checkpoint.')+
        ' Published results use the same fixed viewport on the benchmark machine.'
    }
  }

  const fast = byId('fast'), full = byId('full'), stop = byId('stop')
  const progress = byId('progress'), bar = progress.querySelector('progress')
  const message = byId('error')
  const stage = byId('stage')
  new ResizeObserver(([entry]) => {
    stage.style.setProperty('--scale',entry.contentRect.width/1280)
  }).observe(stage)
  async function run(quick) {
    showTimings()
    const id = quick ? 'fast' : 'full'
    const controller = new AbortController()
    const { signal } = controller
    stop.onclick = () => controller.abort()
    const onVisibility = () => { if (document.hidden) controller.abort() }
    document.addEventListener('visibilitychange',onVisibility)
    fast.disabled = full.disabled = true
    message.hidden = true
    byId('complete').textContent = ''
    bar.value = 0
    byId('status').textContent = 'Loading '+buildIds.length+' production builds…'
    stage.classList.toggle('quick',quick)
    progress.hidden = false
    try {
      const result = await runBenchmarks(stage,buildIds,quick,signal,
        ({id,round,rounds,done,total})=>{
          bar.value = done/total
          const phase = round < 0 ? 'Warm-up' : 'Pass '+(round+1)+' of '+rounds
          byId('status').textContent = phase+' · '+builds[id].name+' · '+(done+1)+' / '+total
        })
      if (!runs[id]) source.add(new Option('Your '+id+' run',id))
      runs[id] = { ...result, groups: summary.groups, versions: environment.versions }
      source.value = id
      workload.value = 'overall'
      selectRun()
      showTimings()
      byId('complete').textContent = (quick ? 'Fast' : 'Full')+' run complete. Showing your results.'
      source.focus({preventScroll:true})
    } catch (error) {
      message.hidden = false
      message.textContent = signal.aborted ? 'Run stopped. Keep this tab visible while benchmarking.' :
        'Run failed. '+error.message+' Previous results are unchanged.'
    } finally {
      document.removeEventListener('visibilitychange',onVisibility)
      progress.hidden = true
      fast.disabled = full.disabled = false
      stop.onclick = null
    }
  }
  byId('row-benchmark').onclick = () => {
    source.value = 'published'
    workload.value = 'many'
    showTimings()
    byId('complete').textContent = ''
    selectRun('ms')
  }
  fast.onclick = () => run(true)
  full.onclick = () => run(false)
  source.onchange = () => {
    byId('complete').textContent = ''
    message.hidden = true
    selectRun()
  }
  metric.onchange = workload.onchange = draw
  selectRun()
}
