const { resolve, dirname } = require('node:path')
const { root, web, paths } = require('./inventory.cjs')
const mode = process.env.REBIT_UPSTREAM
const files = mode === 'web' ? web : mode === 'repository' ? paths : require('./manifest.json').smoke
module.exports = {
  rootDir: root,
  cache: false,
  roots: Array.from(new Set(files.map(path => resolve(root, dirname(path))))),
  reporters: ['default', resolve(__dirname, 'reporter.cjs')],
  testRegex: '/(?:' + files.map(path => path.replaceAll('.', '\\.')).join('|') + ')$',
  testEnvironment: resolve(__dirname, 'environment.cjs'),
  setupFilesAfterEnv: [resolve(__dirname, 'setup.cjs')],
  transform: { '/react-upstream/.*\\.(js|ts|coffee)$': resolve(__dirname, 'transform.cjs') },
  moduleFileExtensions: ['js', 'cjs', 'mjs', 'json', 'node', 'coffee', 'ts'],
  moduleNameMapper: {
    '^dom-event-testing-library$': '<rootDir>/packages/dom-event-testing-library/index.js',
    '^react/package.json$': resolve(__dirname, '../../package.json'),
    '^internal-test-utils/(.*)$': '<rootDir>/packages/internal-test-utils/$1.js',
    '^react(-dom)?(/.*)?$': '<rootDir>/node_modules/rebit-bridge/react$1$2.cjs',
  },
  globals: { __DEV__: false, __EXPERIMENTAL__: false, __PROFILE__: false, __WWW__: false },
  snapshotFormat: { escapeString: false, printBasicPrototype: false },
}
