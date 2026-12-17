import { render, type ComponentChildren } from 'preact'
export function createRoot(target: HTMLElement) {
  return {
    render: (node: ComponentChildren) => render(node, target),
    unmount: () => render(null, target),
  }
}
