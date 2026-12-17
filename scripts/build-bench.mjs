import { build } from 'vite'
import { resolve } from 'node:path'
import solid from '@solidjs/vite-plugin'
import rebit from 'rebitjs/compiler'
import { aliases } from '../vite.config.mjs'

const preact = [
  { find: /^react$/, replacement: 'preact/compat' },
  { find: /^react-dom\/client$/, replacement: 'preact/compat/client' },
  { find: /^react\/jsx-runtime$/, replacement: 'preact/compat/jsx-runtime' },
]
const preactSignals = [
  { find: /^rebitjs$/, replacement: 'preact/compat' },
  { find: /^rebitjs\/client$/, replacement: resolve('bench/preact-client.ts') },
  { find: /^rebitjs\/signals$/, replacement: '@preact/signals' },
  { find: /^rebitjs\/jsx-runtime$/, replacement: 'preact/jsx-runtime' },
]
export const variants = {
  react: ['react', []],
  preact: ['react', preact],
  solid: ['solid', []],
  'preact-signals': ['signals', preactSignals],
  rebit: ['react', aliases],
  'rebit-signals': ['signals', []],
  'compiled-react': ['react', [], true],
  'compiled-signals': ['signals', [], true],
}

export async function buildBench(builds = variants, output = '.bench') {
  for (const [id, [app, alias, compiled, plugins = []]] of Object.entries(builds)) {
    await build({
      root: resolve('bench'), configFile: false, base: './', logLevel: 'error',
      plugins: compiled ? [rebit(compiled === true ? {} : compiled)] : app === 'solid' ? [solid()] : plugins,
      resolve: { alias: [{ find: 'bench-app', replacement: resolve('bench', app.endsWith('.js') ? app : app + '.tsx') }, ...alias] },
      oxc: app === 'solid' ? {} : { jsx: { runtime: 'automatic', importSource: app === 'signals' ? 'rebitjs' : 'react' } },
      build: { target: 'esnext', outDir: resolve(output, id), emptyOutDir: true, assetsInlineLimit: 0 },
    })
  }
}
