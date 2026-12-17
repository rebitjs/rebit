import { cell, keyed } from 'rebitjs/signals'
import { mount as mountSignals } from './signals'

export function mount(target: HTMLElement) {
  return mountSignals(target, keyed, cell)
}
