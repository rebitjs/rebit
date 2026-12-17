import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { measure } from './trace.mjs'

// A separate diagnostic for the 1,000-row replacement. Keep these DOM
// overrides out of the public benchmarks and outside the renderer.
const { environment, results } = JSON.parse(await readFile('results/overview/raw.json','utf8'))
const { viewport } = environment, { assets } = results.rebit
for (const asset of assets) {
  const bytes = await readFile('.bench/overview/rebit/assets/'+asset.name)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256,'Run the matching overview first')
}
const modes = {
  current: 'replaceChildren, append each clone as it is prepared',
  individual: 'remove each old node in order',
  text: 'clear via textContent',
  staged: 'collect prepared clones before appending each to the live body',
}
const keys = Object.keys(modes)
const browser = await launch(), server = await serve()
try {
  const page = await browser.newPage({ viewport })
  const session = await page.context().newCDPSession(page)
  await page.goto(server.base+'/overview/rebit/')
  await page.waitForSelector('#replace')
  await page.evaluate(keys => {
    const body = document.querySelector('tbody')
    const clear = body.replaceChildren, append = body.appendChild
    window.modes = keys
    let stage = []
    body.replaceChildren = function(...args) {
      if (args.length) throw Error('Unexpected anchor')
      if (window.mode === 'individual') {
        while (body.firstChild) body.firstChild.remove()
      } else if (window.mode === 'text') body.textContent = ''
      else clear.call(body)
    }
    body.appendChild = function(row) {
      if (window.mode !== 'staged') return append.call(body,row)
      stage.push(row)
      if (stage.length === 1000) {
        for (const n of stage) append.call(body,n)
        stage = []
      }
      return row
    }
  },keys)
  const samples = []
  for (let i=-2; i<16; i++) {
    const sample = await measure(page,session,async () => {
      const frame = () => new Promise(requestAnimationFrame)
      const body = document.querySelector('tbody')
      window.modes.push(window.modes.shift())
      const click = key => document.getElementById(key).click()
      for (const mode of window.modes) {
        window.mode = null
        click('clear')
        await frame()
        click('create')
        await frame()
        await frame()
        const old = body.firstChild
        if (old.dataset.id !== '1' || body.children.length !== 1000) throw Error('Invalid initial rows')
        window.mode = mode
        performance.mark('start-'+mode)
        click('replace')
        await frame()
        await frame()
        performance.mark('end-'+mode)
        if (body.children.length !== 1000 || old.isConnected ||
            [...body.children].some((row,i) => row.dataset.id !== String(10001+i)))
          throw Error('Invalid replacement for '+mode)
      }
      performance.clearMarks()
    },keys)
    if (i >= 0) samples.push(sample)
  }
  const median = values => {
    values.sort((x,y) => x-y)
    return ((values[7]+values[8])/2).toFixed(2)
  }
  for (const id of keys) {
    console.log(id, 'through paint', median(samples.map(r => r[id].ms)),
      'paired delta', median(samples.map(r => r[id].ms-r.current.ms)),
      'wins', samples.filter(r => r[id].ms<r.current.ms).length)
  }
  await writeFile('results/overview/replacement-probe.json', JSON.stringify({
    chrome: browser.version(), viewport, assets,
    description: 'Separate single-page Rebit diagnostic. Two warm-ups, 16 rotations. Clear and create the initial table before each measurement. Trace the Replace click only. Each variant overrides the table body methods and checks all IDs and disconnection of the first old row.',
    modes, samples,
  }, null, 2)+'\n')
} finally {
  await browser.close()
  server.close()
}
