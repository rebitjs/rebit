import { mount as render, unmount } from 'svelte'
import App from './App.svelte'

export function mount(target) {
  const app = render(App, { target })
  return () => unmount(app)
}
