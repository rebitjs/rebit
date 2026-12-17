const { readdirSync, readFileSync } = require('node:fs')
const { resolve, relative, join } = require('node:path')
const root = resolve(__dirname, '../../.bench/react-upstream')
const paths = []
// Match scripts/jest/config.base.js. Tests outside the browser packages
// remain in the inventory so the denominator is visible even without a host.
function walk(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = join(folder, entry.name)
    if (entry.isDirectory()) walk(file)
    else if (entry.isFile() && /\/__tests__\/[^/]*(\.js|\.coffee|[^d]\.ts)$/.test(file))
      paths.push(relative(root, file))
  }
}
for (const name of ['packages', 'scripts']) walk(join(root, name))
paths.sort()
function classify(path) {
  const name = path.split('/')[1]
  const source = readFileSync(join(root, path), 'utf8')
  if (name === 'react' && /ReactClassEquivalence|MismatchedVersions/.test(path)) return 'react-build'
  if (name === 'react-dom' || name === 'react' || name === 'react-reconciler') {
    if (/['"]react-noop-renderer(?:\/|['"])/.test(source)) return 'noop-renderer'
    if (/['"]react-test-renderer(?:\/|['"])/.test(source)) return 'test-renderer'
    if (
      /(?:require\(\s*|from\s+|jest\.mock\(\s*)['"](?:react-dom-bindings|react-reconciler)(?:\/|['"])/.test(
        source
      )
    )
      return 'react-internals'
    return name
  }
  return 'other:' + name
}
const groups = Object.groupBy(paths, classify)
const web = [...groups.react, ...groups['react-dom'], ...groups['react-reconciler']]
const streaming = web.filter(path =>
  /\/ReactDOM(Float|FizzServer(Browser|Edge|Node)?|FizzStatic(Browser|Node)?)-test\.js$/.test(path)
)
const recovery = web.filter(path =>
  /\/React(ErrorBoundaries-test\.internal|DOMForm-test|Suspense-test\.internal)\.js$/.test(path)
)
const client = web.filter(path =>
  /\/React(DOMImageLoad-test\.internal|DOMFiberAsync-test|DOMFragmentRefs-test|Updates-test)\.js$/.test(path)
)
module.exports = { root, paths, groups, web, streaming, recovery, client }
if (require.main === module) {
  console.log(paths.length + ' React repository suites')
  for (const [name, files] of Object.entries(groups)) console.log(name, files.length)
}
