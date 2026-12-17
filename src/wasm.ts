async function load() {
  const url = new URL('./core.wasm', import.meta.url)
  const fs = 'node:fs/promises'
  const response =
    url.protocol === 'file:' && (globalThis as any).process?.versions?.node
      ? new Response(await (await import(/* @vite-ignore */ fs)).readFile(url))
      : await fetch(url)
  if (!response.ok) throw new Error('Rebit could not load core.wasm: HTTP ' + response.status)
  const options = { builtins: ['js-string'], importedStringConstants: '_' }
  // TypeScript 5.9's DOM declarations predate the compile options argument.
  type Compile<Input> = (source: Input, config: typeof options) => Promise<WebAssembly.Module>
  try {
    return await (response.headers.get('content-type')?.startsWith('application/wasm')
      ? (WebAssembly.compileStreaming as Compile<Response>)(response, options)
      : (WebAssembly.compile as Compile<ArrayBuffer>)(await response.arrayBuffer(), options))
  } catch (cause) {
    throw new Error('Rebit requires WasmGC and WebAssembly JS string builtins', { cause })
  }
}
export const wasm = await load()
