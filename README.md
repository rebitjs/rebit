# Rebit

Rebit is an experimental drop-in replacement for React with a WebAssembly core written in MoonBit. Keep your React imports, JSX and hooks. Add signals where you want finer control over updates, like changing a price without rerendering the whole row.

[Docs](https://rebitjs.com/docs/) · [Run the benchmarks](https://rebitjs.com/#benchmarks) · [npm](https://www.npmjs.com/package/rebitjs)

## Get started

Install Rebit in your Vite project.

```sh
npm install rebitjs
```

Add the Rebit plugin to `vite.config.mjs` and restart Vite. If you already use a React JSX plugin, replace it with `rebit()`.

```js
import rebit from 'rebitjs/compiler'

export default { plugins: [rebit()] }
```

The plugin redirects React imports to Rebit. You can keep using `useState` or pass a signal directly to JSX. In this counter, each click updates just the number.

```jsx
import { useSignal } from 'rebitjs/signals'

export function Counter() {
  const count = useSignal(0)
  return <button onClick={() => count.value++}>Clicks: {count}</button>
}
```

## Benchmarks

The benchmark runs 12 tasks, from creating 10,000 rows to updating a single counter.

**Scripting** estimates JavaScript and Wasm callback time from Chrome traces. **Through paint** measures elapsed time from each click through main-thread paint. Lower is better.

We tested Rebit 0.2.0 in headless Chrome 159.0.8154.58 on an Intel Core i7-6500U at 1280 × 800. Each build had one warm-up and five measured rounds. The tables show the median total across all 12 tasks. The homepage also includes three cold-start rounds per build.

### JSX with `useState`

All three builds run the same components.

| Build | Scripting | Through paint |
| --- | ---: | ---: |
| Rebit JSX | **253.1 ms** | **1,724.2 ms** |
| Preact Compat | 830.6 ms | 2,389.7 ms |
| React Compiler | 986.3 ms | 2,616.4 ms |

### Signals and reactivity

Each build uses its library’s own reactive API.

| Build | Scripting | Through paint |
| --- | ---: | ---: |
| Rebit Signals | **217.9 ms** | 1,839.7 ms |
| SolidJS | 254.8 ms | 1,972.4 ms |
| Svelte | 368.2 ms | **1,838.7 ms** |
| Vue | 651.0 ms | 2,268.1 ms |
| Preact Signals | 853.5 ms | 2,365.9 ms |

[Compare individual tasks](https://rebitjs.com/#benchmarks) · [Download the raw results](https://rebitjs.com/results/overview/raw.json)

## Development

Install [MoonBit](https://www.moonbitlang.com/download/), [Bun](https://bun.sh/), Node.js (22.x from 22.18 or 24.11+) and Chrome. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run dev
```

Open [`/example/`](./example/main.tsx) at the local URL Vite prints for a todo app that uses `useState` for tasks and filters and `useSignal` for the text input.

Open `/tests/demo.html` at the local URL Vite prints to try hooks and signals side by side. Run `bun run build` to build the library or `bun run test` to build and run the test suite.

### Upstream React tests

The pinned React 19.3.1 web audits recorded 3,945 production passes and 4,024 development passes, with 470 and 401 skips respectively. The [compatibility matrix](COMPATIBILITY.md) details skipped and unasserted cases, tested environments, ecosystem fixtures and release checks.

## Support

<a href="https://www.buymeacoffee.com/stagas" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" style="height: 60px !important;width: 217px !important;" ></a>

## License

[MIT](./LICENSE) © 2026 stagas
