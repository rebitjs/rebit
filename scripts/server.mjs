import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'

export async function serve({ isolated = false, onRequest } = {}) {
  const root = resolve('.bench')
  const server = createServer(async (req, res) => {
    if (onRequest?.(req, res)) return
    const path = resolve(root, '.' + req.url.split('?')[0].replace(/\/$/, '/index.html'))
    if (!path.startsWith(root + '/')) return res.writeHead(403).end()
    try {
      const file = await readFile(path)
      res.writeHead(200, {
        'Content-Type': { '.js': 'application/javascript', '.html': 'text/html', '.wasm': 'application/wasm' }[extname(path)],
        'Cache-Control': 'no-store',
        ...(isolated ? {
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        } : {}),
      }).end(file)
    } catch { res.writeHead(404).end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { base: 'http://127.0.0.1:' + server.address().port, close: () => server.close() }
}
