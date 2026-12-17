import { createApp } from 'vue'
import App from './App.vue'

export function mount(target) {
  const app = createApp(App)
  app.mount(target)
  return () => app.unmount()
}
