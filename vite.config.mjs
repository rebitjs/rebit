import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import rebit, { aliases } from './compiler/index.mjs'
export { aliases }

// Match the directory redirect used by static hosts for relative Docs links.
function redirectDocs(server) {
  server.middlewares.use((request, response, next) => {
    if (!/^\/docs(?:\?|$)/.test(request.url)) return next()
    response.writeHead(302, { Location: request.url.replace('/docs', 'docs/') })
    response.end()
  })
}

export default defineConfig(({ command, mode, isPreview }) => {
  // Build runners before Vite reads publicDir, including on clean production builds.
  if (!isPreview && (command === 'serve' || command === 'build')) {
    execFileSync('bun', ['run', 'build:demo'], { stdio: 'inherit' })
    // Let readers install the build documented on this site straight from the archive.
    execFileSync('bun', ['pm', 'pack', '--quiet', '--filename', '.bench/site-public/rebitjs.tgz'])
  }
  return {
    base: command === 'build' ? './' : '/',
    publicDir: '.bench/site-public',
    build: { rollupOptions: { input: ['index.html', 'docs/index.html'] } },
    optimizeDeps: { noDiscovery: true },
    plugins: [rebit({ templates: mode === 'compiled' }), {
      name: 'rebit:site',
      configureServer: redirectDocs,
      configurePreviewServer: redirectDocs,
      transformIndexHtml(html) {
        return html.replace('<!-- install -->', readFileSync('site/install.html', 'utf8'))
      },
    }],
  }
})
