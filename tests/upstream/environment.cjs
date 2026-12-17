const { TestEnvironment } = require('jest-environment-jsdom')
module.exports = class extends TestEnvironment {
  constructor(...args) {
    super(...args)
    // Rebit loads the same release Wasm file here as in a Node SSR app.
    Object.assign(this.global, { URL, Response, TextEncoder, TextDecoder, ReadableStream })
  }
}
