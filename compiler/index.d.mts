import type {} from '../react-types.js'
import type { Plugin } from 'vite'
export const aliases: { find: RegExp, replacement: string }[]
export default function rebit(options?: { delegateClicks?: boolean, templates?: boolean, autoMemo?: boolean }): Plugin
