import { act as reactAct } from './react.js'

let warned = false
export function act<T>(callback: () => T | Promise<T>) {
  if (!warned) {
    warned = true
    console.error('`ReactDOMTestUtils.act` is deprecated in favor of `React.act`. Import `act` from `react` instead of `react-dom/test-utils`. See https://react.dev/warnings/react-dom-test-utils for more info.')
  }
  return reactAct!(callback)
}
export default { act }
