import { version, renderToString as render, renderToStaticMarkup, renderToReadableStream, resume } from './server.js'

export { version, renderToStaticMarkup, renderToReadableStream, resume }
export function renderToString(node: Parameters<typeof render>[0], options?: Parameters<typeof render>[1]) {
  return render(node, options, true)
}
export default { version, renderToString, renderToStaticMarkup, renderToReadableStream, resume }
