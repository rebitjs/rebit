const entries = {
  react: 'rebitjs',
  'react/react.react-server': 'rebitjs/react-server',
  'react-dom': 'rebitjs/dom',
  'react-dom/client': 'rebitjs/client',
  'react-dom/profiling': 'rebitjs/profiling',
  'react-dom/test-utils': 'rebitjs/test-utils',
  'react/jsx-runtime': 'rebitjs/jsx-runtime',
  'react/jsx-dev-runtime': 'rebitjs/jsx-dev-runtime',
  'react/compiler-runtime': 'rebitjs/compiler-runtime',
}
for (const api of ['server', 'static'])
  for (const suffix of ['', '.node', '.edge', '.browser'])
    entries['react-dom/' + api + suffix] = 'rebitjs/' + api + (suffix === '.edge' ? '.browser' : suffix)
entries['react-dom/server.bun'] = 'rebitjs/server.bun'
module.exports = entries
