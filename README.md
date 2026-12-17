<h1 align="center">
  <a href="https://rebitjs.com/"><img src="https://raw.githubusercontent.com/rebitjs/rebit/main/site/rabbit.svg" width="96" height="96" alt="Rebit rabbit"></a>
  <br>
  Rebit
</h1>

<p align="center">
  <strong>An experimental drop-in replacement for React.</strong><br>
  A WebAssembly core built with MoonBit.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/rebitjs"><img alt="Rebit on npm" src="https://img.shields.io/npm/v/rebitjs?style=flat-square&logo=npm&logoColor=white&labelColor=24233b&color=73ffd1"></a>
  <a href="./COMPATIBILITY.md#environments"><img alt="WebAssembly GC core" src="https://img.shields.io/badge/core-WasmGC-81d3ff?style=flat-square&logo=webassembly&logoColor=white&labelColor=24233b"></a>
  <a href="./LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-bca7ff?style=flat-square&labelColor=24233b"></a>
</p>

<p align="center">
  <a href="https://rebitjs.com/docs/"><strong>Docs</strong></a> ·
  <a href="https://rebitjs.com/#benchmarks"><strong>Benchmarks</strong></a> ·
  <a href="./COMPATIBILITY.md"><strong>Compatibility</strong></a>
</p>

<a name="get-started"></a>

## 🚀 Get started

Keep your React imports, JSX and hooks. When only a price changes, a signal can update that number without rerendering the whole row.

**1. Install Rebit in your Vite project.**

```sh
npm install rebitjs
```

**2. Add the plugin to `vite.config.mjs`.** If you already use a React JSX plugin, replace it with `rebit()`. Restart Vite to redirect React imports to Rebit.

```js
import rebit from 'rebitjs/compiler'

export default { plugins: [rebit()] }
```

**3. Try a signal (optional).** You can keep using `useState` or pass a signal directly to JSX. In this counter, each click updates just the number.

```jsx
import { useSignal } from 'rebitjs/signals'

export function Counter() {
  const count = useSignal(0)
  return <button onClick={() => count.value++}>Clicks: {count}</button>
}
```

<a name="benchmarks"></a>

## ⚡ Benchmarks

The benchmark runs 12 tasks, from creating 10,000 rows to updating a single counter. The tables show the median total across all 12 tasks. **Lower is better.**

- **Scripting** estimates JavaScript and Wasm callback time from Chrome traces.
- **Through paint** measures elapsed time from each click through main-thread paint.

### JSX with `useState`

All three builds run the same components.

| Build | Scripting | Through paint |
| --- | ---: | ---: |
| **Rebit JSX** | **253.1 ms** | **1,724.2 ms** |
| Preact Compat | 830.6 ms | 2,389.7 ms |
| React Compiler | 986.3 ms | 2,616.4 ms |

### Signals and reactivity

Each build uses its library’s own reactive API.

| Build | Scripting | Through paint |
| --- | ---: | ---: |
| **Rebit Signals** | **217.9 ms** | 1,839.7 ms |
| SolidJS | 254.8 ms | 1,972.4 ms |
| Svelte | 368.2 ms | **1,838.7 ms** |
| Vue | 651.0 ms | 2,268.1 ms |
| Preact Signals | 853.5 ms | 2,365.9 ms |

<details>
<summary>How we measured performance</summary>

We tested Rebit 0.2.0 in headless Chrome 159.0.8154.58 on an Intel Core i7-6500U at 1280 × 800. Each build had one warm-up and five measured rounds. The homepage also includes three cold-start rounds per build.

</details>

[Compare individual tasks](https://rebitjs.com/#benchmarks) · [Download the raw results](https://rebitjs.com/results/overview/raw.json)

<a name="upstream-react-tests"></a>

## 🧪 Upstream React tests

Rebit runs the React 19.3.1 web tests against a pinned revision.

| Mode | Passed | Skipped |
| --- | ---: | ---: |
| Production | 3,945 | 470 |
| Development | 4,024 | 401 |

The [compatibility matrix](./COMPATIBILITY.md) details skipped and unasserted cases, tested environments, ecosystem fixtures and release checks.

<a name="development"></a>

## 🛠️ Development

Install [MoonBit](https://www.moonbitlang.com/download/), [Bun](https://bun.sh/), Node.js (22.x from 22.18 or 24.11+) and Chrome. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run dev
```

Open either demo at the local URL Vite prints.

| Path | Demo |
| --- | --- |
| [`/example/`](./example/main.tsx) | Todo app with `useState` for tasks and filters and `useSignal` for the text input |
| [`/tests/demo.html`](./tests/demo.html) | Hooks and signals side by side |

Run `bun run build` to build the library or `bun run test` to build and run the test suite.

<a name="support"></a>

## ☕ Support

<a href="https://www.buymeacoffee.com/stagas"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" width="181" height="50"></a>

<a name="license"></a>

## 📄 License

[MIT](./LICENSE) © 2026 stagas
