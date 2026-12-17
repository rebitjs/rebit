import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

// Resolve the types entry as an installed dependency, like a split Vite app.
const cwd = '.bench/types-app'
const pkg = cwd + '/node_modules/rebitjs'
await mkdir(pkg, {recursive:true})
const manifest = JSON.parse(await readFile('package.json','utf8'))
for (const path of ['package.json', ...manifest.files])
  await cp(path,pkg+'/'+path,{recursive:true})
await writeFile(cwd+'/vite.config.ts', "import rebit from 'rebitjs/compiler'; export default { plugins: [rebit()] }")
const html = await readFile('index.html','utf8')
const examples = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)]
  .slice(0,2).map(([,s]) => s.replace(/<[^>]+>/g,'').replaceAll('&lt;','<').replaceAll('&gt;','>'))
assert.match(examples[1], /import { useSignal } from 'react'/)
const files = [...examples, `
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements { 'price-tag': React.Attributes & { amount: number } }
  }
}
function List<T>({ items, render }: { items: T[]; render: (item: T) => React.ReactNode }) {
  return <>{items.map(render)}</>
}
type BoxProps<T extends React.ElementType> = { as: T } & React.ComponentPropsWithRef<T>
declare function Box<T extends React.ElementType>(props: BoxProps<T>): React.JSX.Element
const ref = React.createRef<HTMLAnchorElement>()
const link = <Box as="a" href="/" ref={ref} />
// @ts-expect-error button doesn't accept href
const invalid = <Box<'button'> as="button" href="/" />
const button = <button onClick={event => event.currentTarget.disabled = true} />
const list = <List items={[1, 2]} render={amount => <price-tag amount={amount} key={amount} />} />
async function AsyncPage() { return <>{link}{list}</> }
const html: string = renderToString(<AsyncPage />)
createRoot(document.body).render(button)
`, `
import { useComputed, useSignal } from 'react'
import { useComputed as directComputed, useSignal as directSignal } from 'rebitjs/signals'
const count = directSignal(0)
const double = useComputed(() => count.value * 2)
const output = <div>{count}{double}{directComputed(() => useSignal.name)}</div>
// @ts-expect-error computed signals are read-only
double.value = 1
// @ts-expect-error ordinary objects are invalid children
const invalid = <div>{{value: 1}}</div>
`]
const paths = await Promise.all(files.map(async (source,i) => {
  const file = 'example'+i+'.tsx'
  await writeFile(cwd+'/'+file, source)
  return file
}))
function typecheck(types, ...extra) {
  execFileSync(process.execPath, ['../../node_modules/typescript/bin/tsc','--ignoreConfig','--noEmit','--strict',
    '--module','esnext','--moduleResolution','bundler','--target','es2022','--jsx','react-jsx',
    '--types',types,...paths,...extra],{cwd,stdio:'inherit'})
}
typecheck('react','vite.config.ts')
typecheck('vite/client,rebitjs')

async function bundle(contents, baseline = false) {
  const result = await build({stdin:{contents,resolveDir:process.cwd()},bundle:true,write:false,
    alias:{react:'rebitjs'},tsconfigRaw:{},format:'esm',minify:true,metafile:true,
    plugins: baseline ? [{name:'without-hooks',setup(builder) {
      builder.onLoad({filter:/dist[\\/]index\.js$/}, async ({path}) => ({
        contents:(await readFile(path,'utf8')).replace(/^export .*signal-hooks.*$/m,'')
      }))
    }}] : []})
  const inputs = Object.values(result.metafile.outputs)[0].inputs
  return {code:result.outputFiles[0].text,bytes:result.outputFiles[0].contents.length,hooks:inputs['dist/signal-hooks.js']?.bytesInOutput ?? 0, signals:inputs['dist/signals.js']?.bytesInOutput ?? 0}
}
const entry = "export { useState } from 'react'"
const base = await bundle(entry,true)
const unused = await bundle(entry)
assert.equal(unused.hooks,0)
assert.equal(unused.bytes,base.bytes)
for (const source of ['react','rebitjs/signals']) {
  const dropped = await bundle("import { useSignal, useComputed } from '"+source+"'; "+entry)
  assert.equal(dropped.hooks + dropped.signals,0)
  // Keep the module traversal order identical so that identifier mangling
  // cannot obscure a difference. Require identical code, including its size.
  const ordered = await bundle("import '"+source+"'; "+entry)
  assert.ok(dropped.code === ordered.code, source + ' unused hooks changed the bundle')
  const used = await bundle("export { useSignal, useComputed } from '"+source+"'")
  assert.ok(used.hooks > 0)
}
console.log('Signal imports and examples passed. Unused hooks add zero bytes to',base.bytes,'bytes of JS.')
