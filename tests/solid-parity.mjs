import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { launch } from '../scripts/chrome.mjs'
import { serve } from '../scripts/server.mjs'
import { workloads } from '../scripts/workloads.mjs'

// This replay forces layout and reads pixels. Keep it outside timed runs.
const overview = process.argv.includes('--overview')
const report = overview ? 'results/overview' : 'results/solid'
const { environment, results } = JSON.parse(await readFile(report+'/raw.json', 'utf8'))
const hash = data => createHash('sha256').update(data).digest('hex')
const browser = await launch(), server = await serve()
const parity = { chrome: browser.version(), viewport: environment.viewport, assets: {}, checks: {} }
try {
  const tabs = []
  const ids = overview ? Object.keys(results) : ['rebit','solid']
  const omitEmptyClass = ['compat','svelte'].filter(id=>ids.includes(id))
  for (const id of ids) {
    const dir = (overview ? 'overview/' : 'solid-pair/') + id
    const assets = parity.assets[id] = results[id].assets
    for (const file of assets)
      assert.equal(hash(await readFile('.bench/'+dir+'/assets/'+file.name)), file.sha256, 'Run the matching benchmark first')
    const page = await browser.newPage({ viewport: environment.viewport })
    page.on('pageerror', e => { throw e })
    await page.goto(server.base+'/'+dir+'/')
    await page.waitForSelector('#create')
    tabs.push(page)
  }
  for (const id of Object.keys(workloads)) {
    const snapshots = []
    for (const page of tabs) {
      await page.bringToFront()
      const snapshot = await page.evaluate(async ({id, compareEmptyClasses}) => {
        const click = async el => { el.click(); await Promise.resolve() }
        const byId = id => document.getElementById(id)
        if (id === 'many') await click(byId('clear'))
        if (id === 'one') await click(byId('grid'))
        if (id === 'propagate') await click(byId('derived'))
        const rows = document.querySelector('tbody').children
        await click(id === 'select' ? rows[1].querySelector('.label') :
          id === 'remove' ? rows[1].querySelector('.remove') : byId(id))
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const digest = async text => {
          const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
          return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('')
        }
        const elements = document.querySelectorAll('main, main *')
        const boxes = Array.from(elements, el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return [x,y,width,height]
        })
        const html = document.querySelector('main').innerHTML
        const result = { count: elements.length, html: await digest(html), geometry: await digest(JSON.stringify(boxes)) }
        // Svelte and Preact Compat omit empty row classes. Derive a second exact
        // hash from the reference markup without touching either app's DOM.
        if (compareEmptyClasses)
          result.withoutEmptyRowClasses = await digest(html.replace(/(<tr data-id="\d+") class="">/g, '$1>'))
        return result
      }, {id, compareEmptyClasses: omitEmptyClass.length > 0 && page === tabs[0]})
      snapshots.push({ ...snapshot, viewport: hash(await page.screenshot()) })
    }
    const { withoutEmptyRowClasses, ...reference } = snapshots[0]
    for (let i=1;i<tabs.length;i++) {
      const expected = { ...reference }
      if (omitEmptyClass.includes(ids[i]) && snapshots[i].html !== reference.html) {
        expected.html = withoutEmptyRowClasses
        parity.htmlWithoutEmptyRowClasses ??= {}
        parity.htmlWithoutEmptyRowClasses[ids[i]] ??= {}
        parity.htmlWithoutEmptyRowClasses[ids[i]][id] = snapshots[i].html
      }
      assert.deepEqual(snapshots[i], expected, 'Rendered output mismatch for ' + ids[i] + ' on ' + id)
    }
    parity.checks[id] = reference
  }
  await writeFile(report+'/parity.json', JSON.stringify(parity,null,2)+'\n')
  const exception = parity.htmlWithoutEmptyRowClasses ?
    ' (empty row classes omitted by '+Object.keys(parity.htmlWithoutEmptyRowClasses).join(', ')+')' : ''
  console.log('Matching HTML'+exception+', element bounds and viewport screenshots for all 12 workloads across '+ids.length+' builds')
} finally { await browser.close(); server.close() }
