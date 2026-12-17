import { cp, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

const outDir = resolve('site-dist')
await build({
  mode: 'compiled',
  build: {
    target: 'esnext', outDir, emptyOutDir: true,
  },
})
const files = ['raw.json','summary.json','cold-raw.json','npm-search.json']
if (JSON.parse(await readFile('results/overview/summary.json','utf8')).confirmation) files.push('confirmation.json')
for (const name of files) {
  await cp('results/overview/'+name, resolve(outDir, 'results/overview', name))
}
const pilots = 'results/overview-before-two/stability.json'
await cp(pilots, resolve(outDir,pilots))
for (const font of ['@fontsource-variable/figtree','@fontsource/jersey-15','@fontsource/ibm-plex-mono']) {
  await cp('node_modules/'+font+'/LICENSE', resolve(outDir,'assets/'+font.split('/')[1]+'-license.txt'))
}
