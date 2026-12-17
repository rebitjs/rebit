import { renderToPipeableStream, renderToString } from 'react-dom/server'
import { App, Progressive } from './ssr-app.jsx'
export function render() { return renderToString(<App />) }

export function stream(destination, onError) {
  const ready = Promise.withResolvers()
  const pipe = renderToPipeableStream(<Progressive ready={ready.promise} />, {
    onShellReady() { pipe.pipe(destination) },
    onError,
  })
  return ready.resolve
}
