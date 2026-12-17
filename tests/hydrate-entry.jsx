import { hydrateRoot } from 'react-dom/client'
import { App, Progressive } from './ssr-app.jsx'
if (location.pathname.endsWith('/stream')) {
  const box = document.querySelector('main')
  window.errors = []
  window.shell = box.querySelector('#shell')
  new MutationObserver(records => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node.id === 'revealed') window.firstButton ??= node
  }).observe(document.body, { childList: true, subtree: true })
  const root = hydrateRoot(box, <Progressive />, {
    onRecoverableError(e) { window.errors.push(e.message) },
  })
  window.dispose = () => root.unmount()
}
window.hydrate = () => {
  window.hydrated = false
  const box = document.querySelector('main')
  const original = box.querySelector('button')
  const field = box.querySelector('input')
  field.value = 'edited'
  field.focus()
  field.setSelectionRange(1, 3)
  window.errors = []
  const root = hydrateRoot(box, <App />, { onRecoverableError(e) { window.errors.push(e.message) } })
  window.state = () => [box.querySelector('button') === original, field === document.activeElement,
    field.value, field.selectionStart, field.selectionEnd, ...window.errors]
  window.dispose = () => root.unmount()
}
