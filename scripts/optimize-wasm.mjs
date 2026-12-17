import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, gzipSync } from 'node:zlib'

const optimizer = process.env.WASM_OPT || 'moon-wasm-opt'
const source = '_build/wasm-gc/release/build/core/core.wasm'
const original = readFileSync(source)
// Limit Binaryen to the features used by the runtime. --all-features
// can introduce experimental exact heap types in otherwise portable code.
// Shrink before speed-oriented inlining, then prune unreachable code.
// Keep the open-world model for the closures invoked by the JS host.
const output = execFileSync(optimizer, [source, '-Oz', '-O4', '--gufa', '--converge', '--enable-gc',
  '--enable-reference-types', '--enable-multivalue', '--enable-bulk-memory',
  '--enable-nontrapping-float-to-int', '--enable-sign-ext', '-o', '-'])
const options = { builtins: ['js-string'], importedStringConstants: '_' }
const baseline = new WebAssembly.Module(original, options)
const optimized = new WebAssembly.Module(output, options)
const exportsOf = module => WebAssembly.Module.exports(module).map(e=>e.name+' '+e.kind).sort()
if (JSON.stringify(exportsOf(baseline)) !== JSON.stringify(exportsOf(optimized)))
  throw Error('Binaryen changed the Wasm export surface')
for (const [label,encode] of Object.entries({ raw: b=>b, gzip: gzipSync, brotli: brotliCompressSync }))
  console.log(label, encode(original).length, '→', encode(output).length, 'bytes')
writeFileSync('dist/core.wasm', output)
