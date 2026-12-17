import { build, version } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

// Keep every export of each browser entry point. No benchmark or app code
// participates in tree shaking, minification or compression.
const rebit = ['rebitjs', 'rebitjs/dom', 'rebitjs/client', 'rebitjs/jsx-runtime', 'rebitjs/template']
const react = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']
const entries = {
  jsx: rebit,
  rebit: [...rebit, 'rebitjs/signals'],
  compiler: [...react, 'react/compiler-runtime'],
  compat: ['preact/compat', 'preact/compat/client', 'preact/compat/jsx-runtime'],
  preact: ['preact', 'preact/compat', 'preact/jsx-runtime', '@preact/signals'],
  solid: ['solid-js', '@solidjs/web'],
  vue: ['vue'],
  svelte: ['svelte', 'svelte/internal/client'],
}

function measure(bytes) {
  return { minified: bytes.length, gzip: gzipSync(bytes).length }
}

export async function distributionSizes() {
  const wasm = measure(await readFile('dist/core.wasm'))
  const builds = {}
  for (const [id, imports] of Object.entries(entries)) {
    const { outputFiles } = await build({
      stdin: {
        contents: imports.map((name,i) => `export * as m${i} from '${name}'`).join('\n'),
        resolveDir: process.cwd(),
      },
      // Ignore the project's TypeScript paths which alias React to Rebit.
      tsconfigRaw: {}, bundle: true, write: false, minify: true, legalComments: 'none',
      platform: 'browser', format: 'esm', conditions: ['production', 'module'],
      define: {
        'process.env.NODE_ENV': '"production"',
        __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      },
    })
    const js = measure(outputFiles[0].contents)
    builds[id] = { imports, js }
    if (imports.includes('rebitjs')) builds[id].wasm = wasm
  }
  return { esbuild: version, builds }
}
