import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createServer, preview } from 'vite'
import { launch } from '../scripts/chrome.mjs'
import { overviewBuilds } from '../scripts/overview-builds.mjs'
import { summarize } from '../scripts/overview-report.mjs'
import { rotation } from '../scripts/stability.mjs'

const read = async file => JSON.parse(await readFile('results/overview/'+file+'.json','utf8'))
const raw = await read('raw')
const summary = await read('summary')
const coldRaw = await read('cold-raw')
const coldOverview = await read('cold-summary')
assert.deepEqual(coldOverview, summarize(coldRaw))
assert.equal(coldRaw.environment.cold, true)
assert.equal(coldRaw.environment.warmup, 0)
assert.equal(coldRaw.environment.headed, false)
assert.deepEqual(coldRaw.environment.viewport, raw.environment.viewport)
assert.deepEqual(coldRaw.environment.windowSize, raw.environment.windowSize)
for (const id of raw.environment.order) assert.deepEqual(coldRaw.results[id].assets, raw.results[id].assets)
const audit = JSON.parse(await readFile('tests/upstream/summary.json','utf8'))
const npm = await read('npm-search')
const { builds, workloads, environment } = summary
const check = summary.confirmation ? await read('confirmation') : undefined
const standalone = summary.headToHead ? await read('../solid/raw') : undefined
assert.deepEqual(summary, summarize(raw,check,standalone))
if (standalone) {
  for (const id of ['rebit','solid']) {
    const totals = standalone.results[id].samples.map(sample =>
      Object.values(sample).reduce((sum, action) => sum + action.ms, 0))
    assert.equal(summary.headToHead[id], median(totals))
  }
  const mismatch = structuredClone(standalone)
  mismatch.results.rebit.assets[0].sha256 = 'different'
  assert.equal(summarize(raw,check,mismatch).headToHead,undefined)
}
const useState = ['jsx','compiler','compat']
const signals = ['rebit','solid','preact','vue','svelte']
assert.deepEqual(summary.groups,{ useState, signals })
assert.deepEqual(Object.keys(builds).sort(),[...useState,...signals].sort())
assert.equal(builds.compat.name, 'Preact Compat')
assert.equal(builds.preact.name, 'Preact Signals')
const { devDependencies } = JSON.parse(await readFile('package.json','utf8'))
for (const id of ['vue','svelte']) {
  assert.equal(environment.versions[id], devDependencies[id])
  assert.equal(environment.versions[id], JSON.parse(await readFile('node_modules/'+id+'/package.json','utf8')).version)
}
const apps = overviewBuilds()
for (const id of useState) assert.equal(apps[id][0], 'react')
for (const [source, target] of Object.entries({
  'react': 'preact/compat',
  'react-dom/client': 'preact/compat/client',
  'react/jsx-runtime': 'preact/compat/jsx-runtime',
})) assert.equal(apps.compat[1].find(alias=>alias.find.test(source))?.replacement,target)
assert.equal(apps.preact[0], 'signals')
assert.equal(Object.keys(workloads).length, 12)
for (const name of ['ReactBench','RowView','Cell'])
  assert.ok(environment.compiled.some(x => x.name === name && x.memoSlots > 0))
const wasm = id => raw.results[id].assets.find(file => file.name.endsWith('.wasm')).sha256
assert.equal(wasm('rebit'),wasm('jsx'))
assert.equal(Boolean(summary.previous), Boolean(raw.results.previous))
const keys = Object.keys(workloads)
const prior = JSON.parse(await readFile('results/overview-before-seven/summary.json','utf8'))
assert.deepEqual(summary.focus,keys.filter(key => prior.builds.rebit.ms[key] > prior.builds.solid.ms[key]))
assert.equal(summary.focus.length,7)
const previous = JSON.parse(await readFile('results/overview-before-four/summary.json','utf8'))
assert.deepEqual(summary.rows,summary.focus.filter(key => previous.builds.rebit.ms[key] > previous.builds.solid.ms[key]))
assert.equal(summary.rows.length,4)
const last = JSON.parse(await readFile('results/overview-before-two/summary.json','utf8'))
assert.deepEqual(summary.pair,summary.rows.filter(key => last.builds.rebit.ms[key] > last.builds.solid.ms[key]))
assert.deepEqual(summary.pair,['replace','append'])
assert.deepEqual(environment.rotation, environment.isolated ? [] :
  Array.from({length:environment.rounds},(_,i)=>rotation(environment.order,i)))
const metrics = ['script','ms','layout','style','geometry','draw']
function median(values) {
  const sorted = [...values].sort((a,b) => a-b)
  return (sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2
}
for (const metric of metrics) {
  for (const scope of ['all','focus','rows','pair']) {
    const group = scope === 'all' ? keys : summary[scope]
    const total = sample => group.reduce((sum,key) => sum + sample[key][metric],0)
    const totals = build => scope === 'all' ? build[metric] : build[metric][scope]
    for (const [id,build] of Object.entries(raw.results)) {
      const other = totals(id === 'previous' ? summary.previous : builds[id])
      assert.equal(other.overall,median(build.samples.map(total)))
      const baseline = useState.includes(id) ? 'jsx' : 'rebit'
      if (id === baseline || environment.isolated) {
        assert.equal(other.pairedDelta,undefined)
        continue
      }
      const current = raw.results[baseline].samples
      const differences = build.samples.map((sample,i) => total(current[i])-total(sample))
      assert.equal(other.rebitWins,differences.filter(n=>n<0).length)
      assert.equal(other.pairedDelta,median(differences))
    }
  }
}
for (const { samples } of Object.values(raw.results)) {
  assert.equal(samples.length, environment.rounds)
  for (const sample of samples) {
    for (const key of Object.keys(workloads)) {
      const { script, ms, ticks, meanGHz } = sample[key]
      if (environment.stable) {
        assert.ok(Number.isInteger(ticks) && ticks >= 0)
        assert.ok(ticks ? meanGHz > 0 : meanGHz === null)
      }
      assert.ok(script > 0 && script <= ms)
    }
  }
}

const dev = process.argv.includes('--dev')
const server = dev ? await createServer({
  mode: process.argv.includes('--compiled') ? 'compiled' : 'development',
  server: { host: '127.0.0.1', port: 0 },
}) : await preview({
  configFile: false, base: '/rebit/', build: { outDir: 'site-dist' },
  preview: { host: '127.0.0.1', port: 0 },
})
if (dev) await server.listen()
const browser = await launch()
try {
  const url = server.resolvedUrls.local[0]
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status()>=400) errors.push(r.url()) })
  await page.context().grantPermissions(['clipboard-write','clipboard-read'])
  await page.goto(url)
  await page.waitForSelector('#passed-tests:not(:empty)')
  assert.equal(await page.locator('#playground, [href="#playground"]').count(),0)
  assert.match(await page.innerText('.hero-content'), /drop-in replacement for React/)
  assert.equal(await page.textContent('#passed-tests'), (audit.web.asserted + audit.web.unasserted).toLocaleString('en-US'))
  assert.equal(await page.getAttribute('.test-link','href'), '#react-tests')
  if (!dev) assert.deepEqual((await readdir('site-dist',{recursive:true})).filter(file=>file.endsWith('.html')).sort(),
    ['index.html','docs/index.html','example/index.html', ...Object.keys(builds).map(id=>'runners/'+id+'.html')].sort())
  const docs = url+'docs/'
  if (dev) assert.equal((await page.request.get(url+'docs')).url(),docs)
  const homeLinks = await page.locator('a:not([download])').evaluateAll(links => links.map(a=>a.href))
  const github = 'https://github.com/rebitjs/rebit'
  const support = 'https://buymeacoffee.com/stagas'
  for (const selector of ['header', 'footer']) {
    const region = page.locator(selector)
    assert.equal(await region.getByRole('link',{name:'GitHub'}).getAttribute('href'),github)
    const link = region.getByRole('link',{name:'Support Rebit'})
    assert.equal(await link.getAttribute('href'),support)
    assert.equal(await link.evaluate(a=>a.previousElementSibling?.href),github)
  }
  const supportSection = page.getByRole('region',{name:'Support this project'})
  const supportButton = supportSection.getByRole('link',{name:'Buy me a coffee'})
  assert.equal(await supportButton.getAttribute('href'),support)
  await supportButton.scrollIntoViewIfNeeded()
  await supportButton.locator('img').evaluate(img=>img.decode())
  const license = await page.locator('footer a[href="./LICENSE.txt"]').evaluate(a=>a.href)
  assert.equal(license,url+'LICENSE.txt')
  assert.equal(await (await page.request.get(license)).text(),await readFile('LICENSE','utf8'))
  const homeIds = await page.locator('[id]').evaluateAll(nodes=>nodes.map(el=>el.id))
  for (const selector of ['.docs-link', '#start .text-link'])
    assert.equal(await page.locator(selector).evaluate(a=>a.href),docs)
  for (const [link,source] of [['#footer-report','#audit-download'],['footer a[href$="raw.json"]','#download'],
    ['footer a[href$="distributions.json"]','#sizes a'],['footer a[href$="npm-search.json"]','#map a']])
    assert.equal(await page.getAttribute(link,'href'),await page.getAttribute(source,'href'))
  const checkLink = await page.request.get(url+'results/overview/raw.json')
  assert.deepEqual(await checkLink.json(),raw)
  assert.equal(await page.inputValue('#source'),'published')
  assert.deepEqual(await page.locator('#source option').allTextContents(),['Warm overview','Cold boot overview'])
  assert.match(await page.textContent('#fast-passes'), /1 warm-up and 3 measured passes/)
  assert.match(await page.textContent('#full-passes'), /2 warm-ups and 5 measured passes/)
  for (const id of ['vue','svelte'])
    assert.ok((await page.textContent('#reactivity')).includes(environment.versions[id]))
  const { confirmation } = summary
  if (confirmation) assert.deepEqual(await (await page.request.get(url+'results/overview/confirmation.json')).json(),check)
  const groups = { 'state-chart':useState, 'signal-chart':signals }
  const format = n => n.toFixed(n<1?3:2)+' ms'
  async function checkCharts(data,metric,job) {
    const value = id=>data[id][metric][job]
    for (const [chart,ids] of Object.entries(groups)) {
      const actual = await page.locator('#'+chart+' li').evaluateAll(rows=>rows.map(row=>[
        row.className, row.querySelector('strong').textContent, +row.style.getPropertyValue('--ratio'),
        row.querySelector('span').textContent
      ]))
      const order = [...ids].sort((a,b)=>value(a)-value(b))
      assert.deepEqual(actual.map(row=>row[0]),order)
      const max = value(order.at(-1))
      for (const [id,label,ratio,name] of actual) {
        assert.equal(name,builds[id].name)
        assert.ok(Math.abs((max ? value(id)/max : 0)-ratio)<1e-6)
        assert.equal(label,format(value(id)))
      }
    }
  }
  for (const [chart,ids] of Object.entries(groups)) {
    const time = id => builds[id].script.overall
    const [rebit,...others] = ids
    const peer = others.sort((a,b)=>time(a)-time(b))[0]
    const lines = await page.locator('#'+chart+' .takeaway span').allTextContents()
    assert.deepEqual(lines,[...new Set(ids.includes('compiler') ? [peer,'compiler'] : [peer])].map(id=>{
      const [a,b] = [rebit,id].sort((a,b)=>time(a)-time(b))
      return builds[a].name+' '+(time(b)/time(a)).toFixed(2)+'× faster than '+builds[b].name+'.'
    }))
  }
  await page.selectOption('#source','cold')
  assert.equal(await page.inputValue('#metric'),'startup')
  assert.equal(await page.isDisabled('#workload'),true)
  await checkCharts(coldOverview.builds,'startup','overall')
  assert.deepEqual(await (await page.request.get(await page.locator('#download').evaluate(link=>link.href))).json(),coldRaw)
  await page.selectOption('#metric','geometry')
  assert.equal(await page.isEnabled('#workload'),true)
  await page.selectOption('#workload','append')
  await checkCharts(coldOverview.builds,'geometry','append')
  await page.selectOption('#source','published')
  await page.selectOption('#workload','overall')
  await page.click('#motion')
  assert.equal(await page.getAttribute('#motion','data-paused'),'true')
  await page.click('#motion')
  assert.equal(await page.getAttribute('#motion','data-paused'),'false')

  const scroll = id => page.evaluate(id=>document.getElementById(id).scrollIntoView({behavior:'instant'}),id)
  await scroll('why')
  assert.equal(await page.textContent('#why h2'),'Why Rebit?')
  await page.waitForSelector('.map.active')
  const choices = {react:['compiler'],preact:['preact','compat'],rebit:['jsx','rebit'],
    vue:['vue'],svelte:['svelte'],solid:['solid']}
  const terms = ['react','preact','vue','svelte','solid']
  assert.equal(await page.textContent('#preact-hits'),npm.searches.preact.total.toLocaleString('en-US'))
  const ticks = await page.locator('.tick').evaluateAll(nodes=>nodes.map(el=>[el.dataset.term,el.textContent]))
  assert.deepEqual(ticks,terms.map(term=>[term,term==='preact'?'Compat':npm.searches[term].total.toLocaleString('en-US')]))
  assert.equal(await page.locator('.point').count(),Object.keys(choices).length)
  for (const metric of ['script','ms']) {
    const toggle = page.locator('#map button[data-metric="'+metric+'"]')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-pressed'),'true')
    const best = ids => Math.min(...ids.map(id=>builds[id][metric].overall))
    const times = Object.values(choices).map(best)
    const slowest = Math.max(...times), fastest = Math.min(...times)
    for (const [id,ids] of Object.entries(choices)) {
      const marker = page.locator('.point.'+id)
      const [x,y] = await marker.evaluate(el=>[parseFloat(el.style.left),parseFloat(el.style.top)])
      const time = best(ids)
      assert.equal(await marker.locator('small').textContent(),time.toFixed(2)+' ms')
      assert.ok(Math.abs(x-(10+80*(slowest/time-1)/(slowest/fastest-1)))<.001)
      const term = id==='rebit'?'react':id
      assert.equal(y,20*terms.indexOf(term)+10)
      assert.equal(new URL(npm.searches[term].url).searchParams.get('text'),term)
    }
  }

  await scroll('benchmarks')
  await page.waitForSelector('#charts.active')
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#charts li:last-child i')).transform === 'matrix(1, 0, 0, 1, 0, 0)')
  await page.emulateMedia({ reducedMotion:'reduce' })
  await page.waitForSelector('#motion[data-paused="true"]')
  await page.click('#row-benchmark')
  await page.waitForURL(url+'#benchmarks')
  assert.equal(await page.inputValue('#source'),'published')
  assert.equal(await page.inputValue('#metric'),'ms')
  assert.equal(await page.inputValue('#workload'),'many')
  await checkCharts(builds,'ms','many')
  const options = ['overall',...Object.keys(workloads)]
  assert.deepEqual(await page.locator('#workload option').evaluateAll(opts=>opts.map(o=>o.value)),options)
  for (const metric of metrics) {
    await page.selectOption('#metric',metric)
    for (const job of options) {
      await page.selectOption('#workload',job)
      await checkCharts(builds,metric,job)
      assert.doesNotMatch(await page.textContent('#charts'),/NaN|Infinity|%|\b1\.00× faster/)
    }
  }
  await page.selectOption('#metric','ms')
  if (summary.headToHead) {
    await page.selectOption('#workload','overall')
    const text = await page.innerText('#check')
    for (const id of ['rebit','solid']) assert.ok(text.includes(format(summary.headToHead[id])))
  }
  await page.selectOption('#workload','append')
  await page.getByRole('tab', {name:'Bundle sizes'}).click()
  await page.waitForSelector('#size-chart.active li')
  assert.equal(await page.isVisible('#charts'),false)
  const download = await page.request.get(new URL(await page.getAttribute('#sizes a','href'),url).href)
  const { builds: sizes } = await download.json()
  assert.deepEqual(Object.keys(sizes).sort(),Object.keys(builds).sort())
  const binary = await readFile('dist/core.wasm')
  for (const [id,build] of Object.entries(sizes)) {
    assert.ok(build.imports.every(name => /^(rebitjs|react|react-dom|preact|@preact\/signals|solid-js|@solidjs\/web|svelte|vue)(\/|$)/.test(name)))
    assert.ok(build.js.minified > build.js.gzip && build.js.gzip > 0)
    assert.deepEqual(build.wasm, ['jsx','rebit'].includes(id) ?
      { minified:binary.length, gzip:gzipSync(binary).length } : undefined)
  }
  async function checkSizes(metric) {
    assert.equal(await page.getAttribute('#sizes [aria-pressed=true]','value'),metric)
    const breakdown = await page.textContent('#rebit-size')
    for (const part of [sizes.rebit.js, sizes.rebit.wasm])
      assert.ok(breakdown.includes((part[metric] / 1000).toFixed(2) + ' kB'))
    const bytes = id => sizes[id].js[metric] + (sizes[id].wasm?.[metric] ?? 0)
    const order = Object.keys(builds).sort((a,b) => bytes(a) - bytes(b))
    const bars = await page.locator('#size-chart li').evaluateAll(rows => rows.map(row => [
      row.className, row.querySelector('span').textContent, row.querySelector('strong').textContent,
      +row.style.getPropertyValue('--ratio'),
    ]))
    assert.deepEqual(bars.map(row=>row[0]),order)
    for (const [id,name,label,ratio] of bars) {
      assert.equal(name,builds[id].name)
      assert.equal(label,(bytes(id)/1000).toFixed(2)+' kB')
      assert.ok(Math.abs(ratio - bytes(id)/bytes(order.at(-1))) < 1e-6)
    }
  }
  await checkSizes('gzip')
  await page.click('#sizes [value=minified]')
  await checkSizes('minified')
  await page.focus('#size-tab')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.getAttribute('#timing-tab','aria-selected'),'true')
  assert.equal(await page.isVisible('#sizes'),false)
  await checkCharts(builds,'ms','append')
  assert.equal(await page.isVisible('#check'),!!confirmation)
  if (confirmation) for (const action of Object.values(confirmation.actions)) {
    const text = await page.textContent('#check')
    assert.ok(text.includes(format(action.rebit)) && text.includes(format(action.solid)))
  }

  await page.click('#navigation a[href="#syntax"]')
  assert.equal(await page.textContent('#syntax h2'),'Familiar syntax')
  assert.equal(await page.locator('#syntax .example').count(),2)
  await page.click('.test-link')
  assert.ok(page.url().endsWith('#react-tests'))
  assert.equal(await page.textContent('#audit-version'),audit.tag)
  assert.equal(await page.locator('#streaming').count(),0)
  for (const unit of ['tests','suites','tests']) {
    await page.click('#react-tests button[value='+unit+']')
    assert.equal(await page.getAttribute('#react-tests [aria-pressed=true]','value'),unit)
    for (const key of ['web','development','client','recovery','streaming']) {
      const row = audit[key]
      const counts = unit === 'tests' ? [row.asserted+row.unasserted,row.failed,row.skipped] :
        [row.passedSuites,row.suites-row.passedSuites-row.skippedSuites,row.skippedSuites]
      const group = page.locator('#audit-'+key)
      assert.deepEqual(await group.locator('b').allTextContents(),counts.map(n=>n.toLocaleString('en-US')))
      const widths = await group.locator('i').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().width))
      const total = counts.reduce((a,b)=>a+b)
      const width = widths.reduce((a,b)=>a+b)
      assert.ok(width>0 && widths.every((w,i)=>Math.abs(w-width*counts[i]/total)<1))
    }
  }
  const report = await page.request.get(new URL(await page.getAttribute('#audit-download','href'),url).href)
  assert.equal(await report.text(),await readFile('tests/upstream/RESULTS.md','utf8'))
  async function checkCopy() {
    for (const example of await page.locator('.example').all()) {
      await example.locator('.copy').click()
      await page.waitForFunction(text=>navigator.clipboard.readText().then(value=>value===text),
        await example.locator('code').textContent())
      await example.locator('.copy').getByText('Copied').waitFor()
    }
  }
  async function checkInstaller() {
    for (const manager of ['npm','bun','pnpm','yarn']) {
      await page.click('#'+manager)
      const prefix = manager === 'npm' ? 'npm install' : manager+' add'
      const commands = prefix+' rebitjs'
      assert.equal(await page.textContent('#command code'),commands)
      assert.equal(await page.textContent('#install .copy'),'Copy')
      await page.click('#install .copy')
      await page.waitForFunction(text=>navigator.clipboard.readText().then(value=>value===text),commands)
    }
    await page.focus('#yarn')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.getAttribute('#command','aria-labelledby'),'npm')
  }
  await page.click('.actions .primary')
  assert.ok(page.url().endsWith('#start'))
  await checkInstaller()
  assert.match(await page.textContent('#start .panel code'), /rebitjs\/compiler/)
  const [vite, typescript] = await page.locator('#start .panel').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()))
  assert.ok(vite.bottom <= typescript.top, 'Vite and TypeScript panels must not overlap')
  await checkCopy()
  await page.click('.docs-link')
  await page.waitForURL(docs)
  await page.waitForSelector('#install .copy')
  const docLinks = await page.locator('a:not([download])').evaluateAll(links => links.map(a=>a.href))
  assert.equal(await page.locator('header').getByRole('link',{name:'GitHub'}).getAttribute('href'),github)
  const docIds = await page.locator('[id]').evaluateAll(nodes=>nodes.map(el=>el.id))
  const npmPackage = 'https://www.npmjs.com/package/rebitjs'
  const compatibility = github + '/blob/main/COMPATIBILITY.md'
  assert.ok(homeLinks.includes(npmPackage) && docLinks.includes(npmPackage))
  assert.ok(homeLinks.includes(compatibility) && docLinks.includes(compatibility))
  assert.ok(homeLinks.includes(compatibility + '#performance'))
  for (const href of [...homeLinks, ...docLinks]) {
    const [path,id] = href.split('#')
    if (path === npmPackage || path === github || path === support || path === license || path.startsWith('https://react.dev/')) continue
    if (path === compatibility && (!id || id === 'performance')) continue
    assert.ok(path === url || path === docs,href)
    if (id) assert.ok((path === url ? homeIds : docIds).includes(id),href)
  }
  assert.ok(docLinks.includes('https://react.dev/reference/react/hooks'))
  assert.match(await page.textContent('#setup .panel code'), /rebitjs\/compiler/)
  assert.ok(JSON.parse(await page.textContent('#typescript pre code')).compilerOptions.types.includes('rebitjs'))
  await checkQuickStart(page)
  await checkInstaller()
  await page.click('details summary')
  await checkCopy()
  await page.click('#topics [href="#hooks"]')
  await page.waitForSelector('#topics [href="#hooks"][aria-current]')
  for (const width of [1280,768,390,320]) {
    await page.setViewportSize({width,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),'Docs overflow at '+width)
  }
  await page.click('#contents')
  await page.keyboard.press('Escape')
  assert.equal(await page.getAttribute('#contents','aria-expanded'),'false')
  await page.click('#contents')
  await page.click('#topics a[href="#signals"]')
  await page.waitForSelector('#topics [href="#signals"][aria-current]',{state:'attached'})
  assert.equal(await page.isVisible('#topics'),false)
  assert.ok(page.url().endsWith('/docs/#signals'))
  await page.reload()
  await page.waitForSelector('#signals .copy')
  assert.ok(await page.evaluate(() => {
    const top = document.querySelector('#signals h2').getBoundingClientRect().top
    return top >= document.querySelector('#contents').getBoundingClientRect().bottom && top < innerHeight
  }))
  await page.click('header .brand')
  await page.waitForURL(url)
  for (const width of [1280,768,390,320]) {
    await page.setViewportSize({width,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),'Overflow at '+width)
    for (const metric of ['script','ms']) {
      await page.locator('#map button[data-metric="'+metric+'"]').click()
      assert.ok(await page.evaluate(()=>{
        const map = document.querySelector('#map').getBoundingClientRect()
        const boxes = Array.from(document.querySelectorAll('.point span,.point svg,.point img,.tick'),
          el=>el.getBoundingClientRect())
        return boxes.every((a,i)=>a.width>0 && a.left>=map.left && a.right<=map.right &&
          boxes.slice(i+1).every(b=>a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top))
      }),'Map labels overlap or clip at '+width+'px for '+metric)
    }
  }
  await page.click('#menu')
  await page.click('#navigation a[href="#benchmarks"]')
  assert.equal(await page.getAttribute('#menu','aria-expanded'),'false')
  assert.ok(page.url().endsWith('#benchmarks'))
  await page.goto(url+'?metric=gzip#benchmarks')
  await page.waitForSelector('#size-chart.active li')
  assert.equal(await page.getAttribute('#size-tab','aria-selected'),'true')
  await checkSizes('gzip')
  await page.click('#sizes [value=minified]')
  await checkSizes('minified')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await page.goto(url+'?metric=ms&workload=replace#benchmarks')
  await page.waitForSelector('#charts.active')
  assert.equal(await page.inputValue('#metric'),'ms')
  assert.equal(await page.inputValue('#workload'),'replace')
  assert.equal(await page.inputValue('#source'),'published')
  await checkCharts(builds,'ms','replace')
  await page.setViewportSize({width:1280,height:800})
  await page.goto(url+'#benchmarks')

  // A static host can return its landing page for a missing runner.
  const missingRunner = '**/runners/rebit.html'
  await page.route(missingRunner, route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Fallback</title>',
  }))
  await page.click('#fast')
  await page.waitForSelector('#error:visible')
  assert.match(await page.textContent('#error'), /Could not load the Rebit Signals benchmark page/)
  assert.equal(await page.isEnabled('#fast'),true)
  assert.equal(await page.inputValue('#source'),'published')
  await page.unroute(missingRunner)

  // Each build keeps its frame across rotating rounds. Only one participates in layout.
  const runnerPages = new Set()
  page.on('framenavigated', frame => {
    if (frame.parentFrame()) runnerPages.add(frame.url())
  })
  await page.evaluate(() => {
    const stage = document.querySelector('#stage')
    window.frameRun = { opened: 0, overlap: false }
    new MutationObserver(records => {
      for (const record of records) {
        window.frameRun.opened += Array.from(record.addedNodes).filter(node => node.nodeName === 'IFRAME').length
      }
      if (stage.querySelectorAll('iframe:not([hidden])').length > 1) window.frameRun.overlap = true
    }).observe(stage, { childList: true, subtree: true, attributeFilter: ['hidden'] })
  })
  await page.click('#fast')
  await page.waitForSelector('#progress',{state:'hidden',timeout:120000})
  assert.equal(await page.inputValue('#source'),'fast',await page.textContent('#error'))
  assert.equal(await page.locator('#stage iframe').count(),0)
  assert.deepEqual([...runnerPages].sort(), Object.keys(builds).map(id=>url+'runners/'+id+'.html').sort())
  assert.deepEqual(await page.evaluate(()=>window.frameRun), { opened: Object.keys(builds).length, overlap: false })
  async function checkLocal(fast) {
    const run = await page.evaluate(()=>fetch(document.getElementById('download').href).then(r=>r.json()))
    assert.equal(run.fast,fast)
    assert.deepEqual(run.groups, summary.groups)
    assert.deepEqual(run.versions, environment.versions)
    assert.equal(run.rounds,fast ? 3 : 5)
    assert.equal(run.warmup,fast ? 1 : 2)
    assert.deepEqual(Object.keys(run.samples).sort(),Object.keys(builds).sort())
    for (const metric of fast ? ['script'] : ['script','frame']) {
      for (const [id,samples] of Object.entries(run.samples)) {
        assert.equal(samples.length,run.rounds)
        for (const s of samples) {
          assert.deepEqual(Object.keys(s),keys)
          for (const k of keys) assert.ok(s[k][metric]>=0)
        }
        assert.equal(run.builds[id][metric].overall,median(samples.map(s=>keys.reduce((sum,k)=>sum+s[k][metric],0))))
        for (const k of keys) assert.equal(run.builds[id][metric][k],median(samples.map(s=>s[k][metric])))
      }
      await page.selectOption('#metric',metric)
      await checkCharts(run.builds,metric,'overall')
      await page.selectOption('#workload','append')
      await checkCharts(run.builds,metric,'append')
      await page.selectOption('#workload','overall')
    }
  }
  await checkLocal(true)
  await page.click('#size-tab')
  await page.waitForSelector('#size-chart li')
  await checkSizes('gzip')
  await page.click('#timing-tab')
  assert.equal(await page.inputValue('#source'),'fast')
  console.log('Fast run verified against the downloaded samples')
  await page.click('#full')
  await page.waitForSelector('#stage iframe:visible')
  assert.ok(await page.isDisabled('#fast') && await page.isDisabled('#full'))
  await page.click('#stop')
  await page.waitForSelector('#progress',{state:'hidden'})
  assert.equal(await page.locator('#stage iframe').count(),0)
  assert.equal(await page.inputValue('#source'),'fast')
  assert.equal(await page.isEnabled('#full'),true)
  if (process.argv.includes('--full')) {
    console.log('Starting full browser run')
    await page.click('#full')
    await page.waitForSelector('#progress',{state:'hidden',timeout:600000})
    assert.equal(await page.inputValue('#source'),'full',await page.textContent('#error'))
    await checkLocal(false)
    console.log('Full run verified against the downloaded samples')
  }
  await page.selectOption('#source','published')
  await checkCharts(builds,'script','overall')
  assert.deepEqual(errors,[])
  console.log('Verified homepage and Docs navigation, grouped results, production runner, downloads, stop and installer tabs')
} finally {
  await browser.close()
  await server.close()
}

// Install the published package and run the code shown in Docs.
async function checkQuickStart(page) {
  const root = await mkdtemp(resolve('.bench/docs-app-'))
  try {
    await writeFile(root+'/package.json', '{"private":true}\n')
    execFileSync('npm',['install','--no-package-lock','--no-audit','--no-fund','rebitjs'],{cwd:root})
    for (const [i,file] of ['vite.config.mjs','index.html','main.jsx'].entries())
      await writeFile(root+'/'+file,await page.locator('#setup pre code,#first-component pre code').nth(i).textContent())
    const app = await createServer({root, logLevel:'error', server:{host:'127.0.0.1',port:0}})
    const demo = await browser.newPage()
    try {
      await app.listen()
      await demo.goto(app.resolvedUrls.local[0])
      await demo.getByRole('button',{name:'Clicks: 0'}).click()
      await demo.getByRole('button',{name:'Clicks: 1'}).waitFor()
    } finally {
      await demo.close()
      await app.close()
    }
  } finally {
    await rm(root,{recursive:true,force:true})
  }
}
