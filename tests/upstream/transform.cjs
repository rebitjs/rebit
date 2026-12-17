const { transformSync } = require('esbuild')
const flags = require('./flags.cjs')
function enabled(expr) {
  return expr
    .split('||')
    .map(part =>
      part
        .split('&&')
        .map(term => {
          const token = term.trim()
          const flag = token.replace(/^!/, '')
          if (!Object.hasOwn(flags, flag)) throw Error('Unhandled React flag ' + flag)
          return token.startsWith('!') ? !flags[flag] : flags[flag]
        })
        .every(Boolean)
    )
    .some(Boolean)
}
module.exports = {
  process(source, filename) {
    if (filename.endsWith('.coffee'))
      return { code: require('coffee-script').compile(source, { bare: true }) }
    source = source.replace(/((?:\/\/ @gate [^\r\n]+\s+)+)(it|test|describe)\(/g, (_, comment, method) => {
      const run = Array.from(comment.matchAll(/@gate ([^\r\n]+)/g), m => enabled(m[1])).every(Boolean)
      return comment + method + (run ? '(' : '.skip(')
    })
    if (filename.endsWith('.js')) {
      // As in React's preprocessor, parse Flow with Hermes and resolve JSX
      // lazily so resetModules never leaves a stale JSX runtime in scope.
      const ast = require('hermes-parser').parse(source, { babel: true })
      source = require('@babel/core').transformFromAstSync(ast, source, {
        filename,
        babelrc: false,
        configFile: false,
        retainLines: true,
        plugins: [
          require('@babel/plugin-transform-flow-strip-types'),
          [require(flags.__DEV__ ? '@babel/plugin-transform-react-jsx-development' : '@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
          require('../../.bench/react-upstream/scripts/babel/transform-lazy-jsx-import.js'),
        ],
      }).code
    }
    return transformSync(source, {
      loader: filename.endsWith('.ts') ? 'ts' : 'tsx',
      jsx: 'automatic',
      jsxDev: flags.__DEV__,
      format: 'cjs',
      sourcefile: filename,
      define: { __DEV__: String(flags.__DEV__), __EXPERIMENTAL__: 'false', __PROFILE__: 'false', __VARIANT__: 'false' },
      sourcemap: 'inline',
    })
  },
}
