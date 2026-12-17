const entries = {
  react: 'rebitjs',
  'react/react.react-server': 'rebitjs/react-server',
  'react-dom': 'rebitjs/dom',
  'react-dom/client': 'rebitjs/client',
  'react-dom/test-utils': 'rebitjs/test-utils',
  'react/jsx-runtime': 'rebitjs/jsx-runtime',
  'react/jsx-dev-runtime': 'rebitjs/jsx-dev-runtime',
  'react/compiler-runtime': 'rebitjs/compiler-runtime',
}
for (const api of ['server', 'static'])
  for (const suffix of ['', '.node', '.edge', '.browser', '.bun'])
    entries['react-dom/' + api + suffix] = 'rebitjs/' + api
module.exports = entries
