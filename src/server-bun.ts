import browser from './server-browser.js'
import { renderToPipeableStream, resumeToPipeableStream } from './server.js'

export * from './server-browser.js'
export { renderToPipeableStream, resumeToPipeableStream }
export default { ...browser, renderToPipeableStream, resumeToPipeableStream }
