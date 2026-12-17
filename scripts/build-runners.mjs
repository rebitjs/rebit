import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { buildBench } from './build-bench.mjs'
import { distributionSizes } from './distribution-sizes.mjs'
import { overviewBuilds } from './overview-builds.mjs'

// Serve production bundles independently of the landing page's JSX transform.
// The benchmark documents are loaded as same-origin frames by the landing page.
process.env.NODE_ENV = 'production'
const builds = overviewBuilds()
const dir = '.bench/site-builds'
const dest = '.bench/site-public/runners'
await buildBench(builds, dir)
await rm(dest, { recursive: true, force: true })
await mkdir(dest, { recursive: true })
// Recolor the preview without changing the table dimensions or renderer code.
const palette = '<style>html{color-scheme:dark;background:#081123;color:#b9c9e6}td{border-color:#23314c}button{background:#12203a;color:#c5ddff;border-color:#263859;border-radius:4px}.selected{background:#134a48}</style>'
for (const id of Object.keys(builds)) {
  const html = await readFile(dir+'/'+id+'/index.html','utf8')
  await writeFile(dest+'/'+id+'.html', html.replace('</head>',palette+'</head>')
    .replace('<main>', '<main data-benchmark>').replaceAll('./assets/', './'))
  await cp(dir+'/'+id+'/assets',dest,{ recursive: true })
}
await writeFile(dest+'/distributions.json', JSON.stringify(await distributionSizes(), null, 2))
