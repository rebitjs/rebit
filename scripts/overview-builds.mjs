import { transformAsync } from '@babel/core'
import vue from '@vitejs/plugin-vue'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import rebit from 'rebitjs/compiler'
import { variants } from './build-bench.mjs'

export const plainJSX = {
  name: 'plain-jsx',
  enforce: 'pre',
  async load(id) {
    if (id !== resolve('bench/react.tsx')) return
    const source = (await readFile(id, 'utf8'))
      .replace('memo, useState', 'useState')
      .replace('const RowView = memo(function RowView', 'function RowView')
      .replace('})\nconst Cell = memo(', '}\nconst Cell = ')
      .replace('</span>)', '</span>')
    if (/\bmemo\b/.test(source) || !source.includes('function RowView')) throw Error('Check plain JSX fixture')
    return source
  },
}

export function overviewBuilds(compiled = []) {
  // Run before Vite's TSX lowering. A silent bailout would invalidate this comparison.
  const compiler = {
    name: 'benchmark:react-compiler',
    enforce: 'pre',
    async transform(source, id) {
      if (id !== resolve('bench/react.tsx')) return
      const result = await transformAsync(source, {
        filename: id, configFile: false, babelrc: false, sourceMaps: true,
        parserOpts: { plugins: ['jsx', 'typescript'] },
        plugins: [['babel-plugin-react-compiler', { target: '19', logger: {
          logEvent(_, event) {
            if (event.kind === 'CompileSuccess') {
              const line = event.fnLoc.start.line
              const name = event.fnName ?? source.split('\n')[line-1].match(/const (\w+) = /)?.[1]
              compiled.push({ name, line, memoSlots: event.memoSlots })
            }
          },
        } }]],
      })
      if (!result.code.includes('react/compiler-runtime') ||
          !['ReactBench','RowView','Cell'].every(name => compiled.some(e => e.name === name && e.memoSlots > 0)))
        throw Error('React Compiler skipped a benchmark component')
      return { code: result.code, map: result.map }
    },
    generateBundle(_, bundle) {
      if (!Object.values(bundle).some(b => b.type === 'chunk' &&
          Object.keys(b.modules).some(id => id.includes('react/compiler-runtime'))))
        throw Error('Missing React Compiler runtime in production output')
    },
  }
  return {
    rebit: ['hybrid', [], { delegateClicks: true, autoMemo: true }],
    compiler: ['react', [], false, [plainJSX, compiler]],
    solid: variants.solid,
    jsx: ['react', [], false, [plainJSX, rebit({ delegateClicks: true, autoMemo: true })]],
    preact: variants['preact-signals'],
    compat: [...variants.preact, false, [plainJSX]],
    vue: ['vue/index.js', [], false, [vue()]],
    svelte: ['svelte/index.js', [], false, [svelte()]],
  }
}
