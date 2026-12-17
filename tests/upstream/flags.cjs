const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
// Stable OSS, production build. Read the actual feature constants from the pinned release.
const flags = {
  __DEV__: false,
  experimental: false,
  stable: true,
  variant: false,
  persistent: false,
  www: false,
  fb: false,
  modern: false,
  classic: false,
  source: false,
  build: 'production',
  channel: 'stable',
  TODO: false,
  FIXME: false,
  enableSuspenseList: false,
  enableLegacyHidden: false,
  enableSuspendingDuringWorkLoop: false,
  shouldUseFizzExternalRuntime: false,
  enableUseSyncExternalStoreShim: true,
  enableSchedulingProfiler: false,
}
for (const file of ['scheduler/src/SchedulerFeatureFlags.js', 'shared/ReactFeatureFlags.js']) {
  const source = readFileSync(resolve(__dirname, '../../.bench/react-upstream/packages', file), 'utf8')
  for (const [, name, value] of source.matchAll(
    /export const (\w+)(?:: (?:boolean|number))?\s*=\s*(true|false|__PROFILE__|__EXPERIMENTAL__|\d+);/g
  ))
    flags[name] = /^\d+$/.test(value) ? Number(value) : value === 'true'
}
module.exports = flags
