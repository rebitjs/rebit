# Rebit

Rebit is an experimental React-compatible renderer with a MoonBit WasmGC core, a TypeScript DOM adapter and Preact-style signals. React is a development dependency for comparisons. Rebit renders independently in browsers and on the server.

[Nine-build benchmark results](./results/overview/README.md) · [Rebit vs SolidJS](./results/solid/index.html) · [Head-to-head tables](./results/solid/README.md) · [Fast scripting check](./results/solid/fast/README.md) · [Before and after optimization](./results/solid/optimization.md) · [Eight-build comparison](./results/README.md) · [Counter investigation](./results/counter.md)

## Try it locally

Install MoonBit with the WasmGC backend, Bun, Node.js 22.12 or newer and Chrome. The benchmark and test scripts use Playwright Core with the local browser. Set `CHROME_PATH` if Chrome is outside the standard Linux paths.

The site uses saved benchmark data from `results/`. Restore that directory from your benchmark runs before starting the site or building it for publication. The library build works from a fresh source checkout.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the Vite URL. The landing page includes the [benchmark runner](./site/benchmarks.js) at `/#benchmarks`, highlighted hook and signal examples at `/#syntax`, the positioning map at `/#why`, React test results at `/#react-tests` and setup at `/#start`. Open [Docs](./docs/index.html) at `/docs/` for the Vite guide, hooks, signals and API links. Restart the dev command after changing Rebit or the benchmark apps to rebuild the runner bundles and the installable `rebitjs.tgz` archive.

| Command | What it runs |
| --- | --- |
| `bun run build` | Binaryen-optimized release WasmGC module, ESM entry points and declarations in `dist/` |
| `bun run build:opt` | Alias for `bun run build` |
| `bun run test` | Build, MoonBit tests, TS checks against Rebit and React, Chrome integration tests and demo |
| `bun run test:smoke` | Build and run the Chrome checks and demo once with the compiled templates and delegated clicks used by the fast benchmark |
| `bun run test:compat` | Run the [same TSX app](./tests/compat-app.tsx) against React and Rebit, then test [streaming and hydration](./tests/streaming.mjs) over HTTP and [client recovery](./tests/recovery.mjs) in Chrome |
| `bun run test:react` | Run the 110 selected React regression suites against Rebit |
| `bun run test:react:client` | Run the four upstream image loading, async rendering, fragment ref and update batching suites |
| `bun run test:react:recovery` | Run the three upstream error boundary, form and Suspense scheduling suites |
| `bun run test:react:streaming` | Run the eight upstream streaming, static rendering and resource suites on their own |
| `bun run test:react:inventory` | Fetch and verify the upstream archive and list discovered suites by group |
| `bun run test:react:web` | Run the modern React acceptance tests across all 161 web suites |
| `bun run test:react:all` | Attempt all 372 discovered repository suites, including private renderers and tooling |
| `bun run test:react:report` | Print a Markdown report from the web and remaining runs. Add `--repository` after a full repository run or `--write` to update the saved results |
| `bun run dev:compiled` | Launch the site with the Rebit compiler |
| `bun run build:site` | Build the standalone site in `site-dist/`. Serve this directory at the root or under a URL prefix |
| `bun run test:site` | Build the site, check the saved samples, exercise the fast run, stop a full run and test the charts, Docs and packaged counter example in Chrome |
| `node tests/site.mjs --dev` | Run the same browser checks on the Vite dev server. Add `--compiled` for the template compiler |
| `bun run test:site --full` | Also complete a full in-page run and verify both metrics against its downloaded samples |
| `bun run bench:overview` or `bun run bench:stable` | Run eight paced production builds with one warm-up and five measured rounds |
| `bun run bench:overview --compare-previous --stable` | Add the previous Rebit Signals bundle to the rotation as a control, with two warm-ups and twenty measured rounds |
| `bun run bench:confirm` | Reuse the two measured bundles in a fresh Chrome session with two warm-ups and eight alternating rounds, then add a separate table to the overview |
| `bun run test:overview-parity` | Replay all measured builds and check HTML, element bounds and viewport pixels |
| `bun run bench:host results/overview` | Replay measured bundles to count Wasm imports, individual row registrations, clones and live DOM mutations |
| `node scripts/layout-control.mjs` | Compare two tabs of the same Rebit bundle with SolidJS over twelve rounds and save layout diagnostics in `results/layout-control.json` |
| `node scripts/replacement-probe.mjs` | Isolate table removal and insertion strategies on the measured Rebit Signals bundle |
| `node scripts/overview-report.mjs` | Regenerate the landing page data and Markdown from the overview samples |
| `bun run bench:npm` | Refresh the npm search snapshot for the ecosystem map |
| `bun run bench:fast` | Compare Rebit and SolidJS without frame waits. Two warmups and six measured rounds |
| `bun run bench` or `bun run bench:solid` | Compare the same two builds through paint. One warmup and four measured rounds |
| `bun run test:solid` | Verify both two-build reports in Chrome |
| `bun run test:parity` | Compare HTML, element bounds and viewport pixels of the measured builds after all 12 actions |
| `bun run bench:host results/solid` | Audit Wasm imports and DOM clones on the Rebit bundle from the head-to-head run |
| `bun run bench:counter results/solid` | Repeat single clicks on the same mounted grid for Rebit and SolidJS |
| `bun run bench:all` | Run the earlier eight-build suite with five warmups and 30 measured rounds |
| `bun run bench:all --quick` | One eight-build smoke run under `.bench/quick/` |
| `bun run bench:host` | Count Wasm-to-host calls separately using the last eight-build run's bundles |
| `bun run bench:counter` | Measure repeated single clicks on the same mounted grid using the last eight-build run's bundles |
| `bun run test:report` | Check the saved samples and exercise the offline dashboard in Chrome |
| `node scripts/report.mjs` | Regenerate both reports from the saved raw samples |

## Publish the static site

Run `bun run build:site` on the machine with the benchmark data. Copy the contents of `site-dist/` to a web root on the VPS, such as `/srv/rebit`. The build includes the docs, browser runners, package archive and benchmark downloads used by the site.

Point the site's DNS to the VPS and add a site block to the Caddyfile. Replace `rebit.example.com` with the public hostname and make sure Caddy can read the web root. Caddy can provision HTTPS when ports 80 and 443 are reachable. [Caddy HTTPS setup](https://caddyserver.com/docs/automatic-https)

```caddyfile
rebit.example.com {
    root * /srv/rebit
    encode zstd gzip
    file_server
}
```

## Optimize the Wasm module

Every release build, including the test and benchmark builds, runs MoonBit’s bundled `moon-wasm-opt -Oz -O4 --gufa --converge`. The first pass reduces code size before speed-oriented inlining and global flow analysis. The optimizer keeps the open-world model because JS can invoke MoonBit callbacks. Set `WASM_OPT` to select a compatible Binaryen executable.

The [build script](./scripts/optimize-wasm.mjs) validates the module and its exported names and kinds, then reports raw, gzip and Brotli sizes. The original MoonBit output stays in `_build/wasm-gc/release/build/core/core.wasm`. The optimized module goes to `dist/core.wasm`. Enable gzip or Brotli on the server and serve Wasm as `application/wasm`.

### Runtime optimization measurements

The [paired measurements](./results/overview/optimization.json) compare this optimization pass with commit `05bd293` in Chrome 159. The Wasm module shrank from 30,273 to 19,667 bytes. The entire Signals browser distribution, with JavaScript and Wasm compressed separately, went from 50,656 to 46,557 bytes gzipped.

MoonBit links subscriptions in read order and skips searching for an existing dependency when a fresh signal has no listeners. In a separate test, subscribing an effect to 5,000 fresh signals took a median 0.70 ms, down from 25.26 ms. The keyed fallback uses a native JavaScript `Map` for string keys. For a single compiled component root, MoonBit can reuse the root directly and the host can clone, initialize and insert a new one in one call.

Across 24 alternating pairs in fast mode, the median paired `useState` time fell 19% for updating every tenth row, 39% for one counter and 35% for 1,000 counters. Updating 1,000 counters took 6,165 host calls, down from 16,165. The total across all 12 actions fell 5.9% for `useState` and 0.3% for Signals. Both total-time intervals included zero. Signals bulk updates were 17% slower in that sample, though a separate 32-pair check found a 0.8% difference on the first bulk click and 0.1% over repeated clicks. These fast runs end at a microtask checkpoint. The published comparisons below include separate through-paint measurements.

## Compare useState and native reactivity

Run `bun run bench:overview` in headless Chrome to refresh the homepage’s [warm results](./results/overview/raw.json), including scripting, through paint and the rendering phases. Run `bun run bench:overview --cold` for the [cold results](./results/overview/cold-raw.json). Each cold sample uses a fresh browser context with no warm-up and records first contentful paint separately from the workloads. Use `--fast` for a separate [scripting comparison](./results/overview/fast-raw.json).

For a separate head-to-head total, follow with `bun run bench --rounds=18 --warmup=2` and `node scripts/overview-report.mjs`. The overall through-paint chart includes that comparison when the bundles, browser, CPU, viewport and pacing match. See the [layout checks](./results/overview/paint.md) for variation across runs. Rebuild the static site after updating the report.

The page compares Rebit JSX with React Compiler and Preact Compat using the same `useState` source without manual memoization. The second chart compares Rebit Signals, SolidJS, Preact Signals, Vue refs and Svelte runes. Each group uses its own scale, and a shared selector sets the metric and workload. Use `/?metric=ms#benchmarks` for through-paint results or `/?metric=ms&workload=append#benchmarks` for a single action. The [full report](./results/overview/README.md) pairs each build with the Rebit implementation in its own group. The [earlier layout investigation](./results/overview-before-compat/paint.md) stays with its original samples.

The **Bundle sizes** tab at `/?metric=gzip#benchmarks` compares the browser distributions of all eight variants on one scale. Each site build [bundles the production entry points](./scripts/distribution-sizes.mjs) with esbuild, retaining all their exports and runtime dependencies. The benchmark app, server code and build tools are excluded. Switch between minified and gzipped bytes. Rebit includes its release Wasm file, compressed separately. The download lists the entry points and byte counts for each variant. An app that uses only some exports can ship less code.

The [trace reader](./scripts/trace.mjs) measures the union of main-thread callback and microtask intervals overlapping the click-to-paint window. It clips a microtask checkpoint that began before the click to the start marker. This includes rendering queued through promises, such as Vue’s updates, without counting nested callbacks twice.

The [parity replay](./tests/solid-parity.mjs) checks the HTML, every element’s bounds and the viewport screenshot for each action. Svelte and Preact Compat omit empty class attributes from unselected rows. For those two builds the replay accepts the exact reference HTML with those attributes removed and records its separate hash. It keeps all other comparisons exact.

### Ecosystem and speed

The map uses the fastest published build per library for the selected metric across all twelve actions. Horizontal position is proportional to the reciprocal of the median time, relative to the slowest library on that chart. Hover over a marker to see which build supplied the timing. The numbered rows rank npm search results. Preact sits just below React because `preact/compat` provides partial access to its ecosystem. The caption shows the separate `preact` search total. Rebit uses React’s row as a compatibility target. Its current React support is partial.

The [npm snapshot](./results/overview/npm-search.json) includes the registry URLs, UTC date and search totals. Search results can overlap or include unrelated uses of the same words, particularly `solid`. These counts are a rough indicator of ecosystem size. Refresh them with `bun run bench:npm` before rebuilding the site. No visitor requests are sent to npm.

### Run on the page

Both buttons run all twelve [workloads](./scripts/workloads.mjs) locally with the [production build definitions](./scripts/overview-builds.mjs) from the overview. The site builds these apps separately from the page. It loads them only on demand into temporary, same-origin frames with 1280 × 800 viewports. Each build sees the same inputs and DOM checks.

- **Run fast** takes one warm-up and three measured passes per build. It measures each click until the following microtask, without waiting for frames. Short timings can round to zero.
- **Run full** takes two warm-ups and five measured passes per build. Both modes rotate build order and reuse one mounted frame per build across rounds. The chart shows the median of the measured passes. It also measures the interval from a click inside an animation frame to the next animation frame. That interval includes refresh scheduling. It differs from the main-thread paint events recorded by Chrome tracing.
- Keep the tab visible. Stopping a run or leaving the tab preserves completed results. The source selector switches between the published results and the most recent local run of each kind. Download the selected JSON before reloading the page to keep local results.

The overview and two-build through-paint runners use `--stable` by default. Each tab settles for 1,200 ms. All builds pause for 850 ms after validation before replacement, update and append. The pauses sit outside click-to-paint measurements. The runner rotates builds in one Chrome session. Each build uses the same fixed window and viewport, and its app clears rows and counters after every pass. The fast overview skips tracing and measures click plus microtask time.

On Linux, where available, the runners sample reported frequency across logical CPUs about every 12 ms and save the mean and sample count during each layout. Missing readings use `null` and zero. These observations describe the machine as a whole. We leave CPU power settings unchanged and keep every round at its measured duration. Use `--no-stable` to omit pauses and clock sampling or `--settle-ms` to override the initial delay. The fast scripting loop still skips frames and cooldowns.

The separate layout control verifies both asset hashes and runs the same workload sequence in two independent Rebit tabs alongside SolidJS. It records layout wall time, renderer thread CPU time when Chrome exposes it and optional Linux CPU frequency samples. The frequency is an average across logical CPUs. These readings help interpret variation and never adjust the published times.

For a before-and-after comparison, first save a normal overview run, then change Rebit and use `--compare-previous`. Keep the old bundle in `.bench/overview/rebit` until the runner verifies its hashes and saves a copy. Both versions use the same timed interactions. The optional `--settle-ms` interval applies after each tab activation and before tracing. The Markdown report includes that control. The two public charts show only the eight current implementations.

[React Compiler, Preact Compat and Rebit JSX](./bench/react.tsx) share a TSX application with no manual memoization in the overview. The [Preact Compat build](./scripts/build-bench.mjs) maps React, the client root and the JSX runtime to their Preact compatibility entry points. In the overview JSON, `compat` identifies Preact Compat and `preact` identifies Preact Signals. [The runner](./scripts/overview.mjs) applies [React Compiler before JSX lowering](https://react.dev/learn/react-compiler/installation), checks [compiler events](https://react.dev/reference/react-compiler/logger) for all three components, and verifies the compiler runtime in the output. Use the same-source comparison to estimate what changing the renderer and JSX transform alone can achieve.

[Rebit Signals](./bench/hybrid.tsx), [Preact Signals](./bench/signals.tsx) and [SolidJS](./bench/solid.tsx) use signals. [Vue](./bench/vue/App.vue) uses keyed row and cell components with reactive rows, refs and computed values. [Svelte](./bench/svelte/App.svelte) uses keyed each blocks, state and derived runes. Both use their production Vite plugins. All implementations share the [data model](./bench/model.ts) and click sequence.

For the separate [three-way comparison of the defaults](./results/defaults/README.md), run `bun run bench:overview --defaults --headed --rounds 12` on a desktop with Chrome. It removes the two manual `memo` calls before building the same TSX with React, React Compiler and Rebit's default JSX plugin.

## Iterate against SolidJS

Run `bun run bench:fast` while tuning. It measures each click and the following microtask with a high-resolution clock. It validates the DOM before advancing and skips frame waits. The [fast report](./results/solid/fast/index.html) is written separately so it cannot overwrite the [traced comparison](./results/solid/index.html).

Run `bun run bench` when you need Chrome trace timings through paint. Use `bun run bench --warmup 3 --rounds 16` to repeat the longer comparison. Both commands build just two production apps, alternate the first tab each round and use the same 12 actions. The reports show median time and the number of paired rounds Rebit won. The two timing methods capture different work. Compare the builds within each report, especially for sub-millisecond results.

The traced dashboard separates scripting, style and layout, and main-thread paint work. Through paint covers the full interval from click to the last paint in the measurement window. Individual phases can overlap. Use `?metric=script`, `?metric=layout` or `?metric=draw` to open a specific phase. The [first hybrid optimization run](./results/solid-first-pass/optimization.md) is archived separately.

Run `bun run bench:host results/solid` separately to count calls from Wasm into the JS host on the measured Rebit build. The [audit](./results/solid/host-calls.json) checks bundle hashes and counts deep DOM clones independently. Operations inside a JS helper and callbacks from JS into MoonBit are outside the import count.

The [Rebit entry point](./bench/hybrid.tsx) uses compiled Signals, the fastest Rebit build in the earlier suite by the geometric mean of per-workload median scripting times relative to SolidJS. It uses one configuration for every action. MoonBit manages reconciliation, batching and dependency tracking. The JS adapter attaches single text and class bindings directly. The [SolidJS app](./bench/solid.tsx) uses the Solid compiler, native signals and `For`.

The optional Vite setting `rebit({ delegateClicks: true })` shares a document listener for compiled JSX click handlers. It supports bubbling, `currentTarget` and propagation cancellation. It requires a bubbling click that reaches the document. Native listeners on intervening ancestors can run first. The default uses native listeners on individual elements.

## Compile JSX templates with Vite

Build and install the local package. Rebit installs `@babel/core` automatically for the Vite compiler. The compiler runs in Vite and stays out of the browser bundle.

```ts
import { defineConfig } from 'vite'
import rebit from 'rebitjs/compiler'

export default defineConfig({ plugins: [rebit()] })
```

The plugin configures the automatic JSX runtime and React aliases. Pass `rebit({templates: false})` to keep the aliases and run the standard renderer. Existing React TSX and Rebit signal bindings use the same transform. For a local example run `bun run dev:compiled`.

For example, the compiler hoists the fixed structure of this row once per module.

```tsx
function Row({ id, label }) {
  return <tr data-id={id}><td>{id}</td><td className="label">{label}</td></tr>
}
```

The first mount creates a detached DOM prototype. Each instance clones it once. For eligible trees the generated initializer checks the dynamic values, resolves shared DOM paths once and writes text, classes, attributes and delegated actions directly. A subtree or a regular signal can select the general patcher before any writes occur. Subsequent renders compare the three values in this example. The static cells and class never need individual VNodes. Expressions are evaluated in JavaScript, and strings are assigned as text without parsing HTML.

- The pre-transform handles `.jsx` and `.tsx` files outside `node_modules`. It compiles stable HTML returns, including arrow functions in list maps and direct children of returned fragments.
- Components, conditional return sites, spread props, refs, nested keys and unsupported elements keep the normal JSX path. This preserves the existing runtime's compatibility limits.
- MoonBit still owns the component and signal lifetimes. An expression can switch between plain text, direct signal bindings and keyed subtrees inside a cloned template. A signal update can patch its position without another render.
- The compiler changes runtime output only. TypeScript still uses its own module resolution. See the local path mappings in `tsconfig.json`.

### Automatic memoization

The default plugin can skip rendering `Row` above when its props are unchanged. It recognizes named, module-level components declared with `function` or `const` that return one stable HTML template. Eligible expressions use immutable props, literals and simple local values, including state from named `useState` and `useSignal` imports. The compiler leaves explicit `memo` wrappers, unknown calls during render, mutable external reads and unsupported JSX alone.

For components that destructure multiple props, the compiler compares those fields with `Object.is`. Other eligible components use the existing shallow comparison. State updates, tracked signal changes and new refs still trigger updates. For a component that displays just one prop as text, Rebit can patch a changed number or string directly in the mounted template.

Treat props as immutable and keep render-time reads pure. Replace a changed object instead of editing it in place. If a component depends on mutations or side effects in property getters, put `"use no memo"` at the start of its function body or module. Use `rebit({ autoMemo: false })` to turn off automatic memoization throughout the build while keeping template compilation and explicit `memo` calls.

### Memoized lists

The compiler can skip creating unchanged component descriptions for a direct, index-keyed mapping inside a template, including a branch of a conditional.

```tsx
const Tile = ({ value }) => <span>{value}</span>
function Grid({ values }) {
  return <div>{values.map((value, i) => <Tile key={i} value={value}/>)}</div>
}
```

For this pattern the compiler hoists the mapper. The runtime snapshots the array during render and compares each item with `Object.is`. When the same site keeps the same length and the component uses default memoization, only changed positions need new descriptors and calls into the renderer. The scan is still linear. Direct signal bindings avoid the scan for a single write.

The mapper must return a self-closing component bound to a module-level constant, with the index as its key and the item as its only other prop. Custom comparators, sparse arrays, custom map implementations and length changes use full reconciliation. Keep stable item keys for reorderable lists where state should follow the item.

## Use React TSX

Run `bun run build` in this checkout. Install it in your Vite application with `bun add /path/to/rebit`. Keep the original React imports. Start with the standard renderer so components that inspect, clone or pass through JSX see regular elements.

```ts
import { defineConfig } from 'vite'
import rebit from 'rebitjs/compiler'

export default defineConfig({ plugins: [rebit({ templates: false })] })
```

The [alias list](./compiler/index.mjs) maps `react`, its JSX and compiler runtimes, `react-dom`, `react-dom/client`, `react-dom/server`, `react-dom/static` and `react-dom/test-utils` to Rebit. Apply equivalent aliases in every build, including server bundles and third-party dependencies. Externalized modules that bypass the aliases can still import real React.

TypeScript can keep the React declarations in an existing project. To check code against Rebit’s declarations, map those paths as in [tsconfig.json](./tsconfig.json). The benchmark and compatibility app typecheck against both sets of declarations.

```tsx
import { useState } from 'react'
import { createRoot } from 'react-dom/client'

function Counter() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(n => n + 1)}>{count}</button>
}

const root = createRoot(document.getElementById('root')!)
root.render(<Counter />)
```

The ESM loader uses top-level await and resolves `core.wasm` relative to the runtime module. Serve the binary with the `application/wasm` MIME type for streaming compilation. The browser must support WasmGC and JavaScript string builtins. There is no JavaScript fallback.

## Use signals

With the Rebit Vite plugin, import `useSignal` and `useComputed` from either `react` or `rebitjs/signals`. Both names resolve to the same functions. The plugin aliases React at runtime. Stock React does not export these hooks.

TypeScript picks up the signal hooks and JSX children automatically when your app includes the Vite config that imports `rebitjs/compiler`. Importing the `rebitjs` entry point also loads the declarations.

If Vite and your app use separate TypeScript projects, append `"rebitjs"` to your app’s existing `compilerOptions.types` list in `tsconfig.app.json`. Keep your other entries.

```json
{ "compilerOptions": { "types": ["vite/client", "rebitjs"] } }
```

If you prefer to leave `types` unset, `import type {} from 'rebitjs/react-types'` in an included `env.d.ts` also works.

```tsx
import { useComputed, useSignal } from 'react'

function Counter() {
  const count = useSignal(0)
  const doubled = useComputed(() => count.value * 2)
  return (
    <button onClick={() => count.value++}>
      {count} × 2 = {doubled}
    </button>
  )
}
```

- Reading `count.value` during component execution subscribes that component. Passing `{count}` as a text child or a DOM prop attaches a direct binding. Direct updates keep the existing DOM node and skip component execution.
- `signal(initial)` creates a writable source. `computed(fn)` creates a lazy, read-only source. The hook variants preserve identity across renders.
- `cell(initial)` is a writable signal optimized for a single text or class binding in a compiled template. The first tracked read creates a MoonBit source, so components, computed values, effects and additional bindings can observe it too.
- `keyed(view)` returns a list mapper for immutable records. Create it once per list. The view must return a keyed JSX element and depend only on the record. Use direct signal bindings for changing fields. Reading `.value` inside the mapper would capture a snapshot because unchanged records reuse their previous views.
- `batch(fn)` groups writes. Source values are available immediately. Direct bindings and effects flush at the outermost batch boundary. Component updates and state setters coalesce in a microtask.
- `effect(fn)` runs immediately and returns an idempotent disposer. An effect may return its own cleanup. Effects created during component execution are also stopped on unmount. Each call creates an effect, so avoid registering one repeatedly on each render. Use `untracked(fn)` for incidental reads.

## Streaming HTML

Rebit can send a page shell while a component inside `Suspense` is waiting for data. Each completed section travels in a later chunk. This Web Streams example uses a promise supplied by the request handler.

```tsx
import { Suspense, use } from 'rebitjs'
import { renderToReadableStream } from 'rebitjs/server'

function Price({ value }: { value: Promise<string> }) {
  const price = use(value)
  return <>
    <link rel="stylesheet" href="/price.css" precedence="product" />
    <strong>{price}</strong>
  </>
}

export async function product(value: Promise<string>, signal: AbortSignal) {
  const html = await renderToReadableStream(
    <main>
      <h1>Concert tickets</h1>
      <Suspense fallback="Checking price…">
        <Price value={value} />
      </Suspense>
    </main>,
    { signal }
  )
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}
```

Pipe the response right away to show the fallback, or await `html.allReady` before reading for the finished tree. On Node, use `renderToPipeableStream` and pipe to the response in `onShellReady`. Pass a `nonce` with a matching Content Security Policy when inline scripts require one. To make the page interactive, call `hydrateRoot` from `rebitjs/client` with the matching client tree.

Rebit collects document metadata, deduplicates resource hints per request and orders managed stylesheets by `precedence`. In this example the browser keeps the fallback visible while the late stylesheet loads. You can also request resources directly with `preload`, `preconnect` and `preinit` from `rebitjs/dom`.

For static generation, `prerender` and `prerenderToNodeStream` from `rebitjs/static` return a prelude and optional postponed state. An interrupted prerender can continue with `resume` or `resumeToPipeableStream` from `rebitjs/server`. Keep the same Rebit build and tree structure, and send the prelude before the resumed chunks.

## Compatibility boundary

Rebit targets the React 19.3.1 production APIs. Its `version` export identifies the Rebit package. The production `Profiler` renders its children without collecting timings. Its native renderer supports elements and children utilities, function and class components, state and reducer hooks, refs, effects, memoization, context, external stores, error boundaries, portals, HTML and SVG, forms and actions. Signals remain available through `rebitjs/signals`. Use stable sibling keys and a consistent hook order.

Compatibility is partial. Verify the behavior your application relies on before switching.

- Calls to `createRoot(...).render(...)` now batch asynchronously. If code needs to read the DOM immediately, use `flushSync(() => root.render(...))` from `rebitjs/dom`. Suspense, Activity and transitions support common cases. Scheduling, cancellation, effect timing and event propagation can differ from React.
- Rebit supports string output, static markup, progressive streams and hydration of its own markup. Selective hydration, mismatch recovery and document updates still differ from React. Resuming uses Rebit’s own state and instructions. React Server Components and cross-runtime wire compatibility are unsupported.
- Development Strict Mode checks, React internals, DevTools integration, CommonJS loading, type declarations and third-party library compatibility have gaps. The optional template compiler also uses optimized element representations.
- The [benchmarks](./results/overview/README.md) measure client-side DOM workloads. They do not measure server throughput, time to first byte or hydration latency.

### Upstream React tests

The [fetch script](./tests/upstream/fetch.mjs) downloads the full [facebook/react v19.3.1 archive](https://github.com/facebook/react/tree/61aa00df822d0eb76d0362eb8b6fdd3527693efe), verifies the [pinned SHA-256 digest](./tests/upstream/manifest.json), and extracts the source, snapshots, fixtures and MIT license into `.bench/react-upstream`. The cached archive works offline. This step requires `tar`. The separate Chrome comparison in `bun run test` works without an upstream checkout.

The [inventory](./tests/upstream/inventory.cjs) uses React's base Jest roots and test filename pattern under `packages` and `scripts`. The web group includes suites from React, React DOM and the reconciler after checking for direct dependencies on private renderers, internals and build artifacts. This classification is a heuristic. The other 211 files include 72 depending on the no-op renderer, 6 on the test renderer, 10 on private internals, 2 build checks and 121 from other packages or tools.

```sh
bun run test:react
bun run test:react:web 'ReactUpdates-test|ReactDOMRoot-test'
bun run test:react:web --remaining
bun run test:react:all
```

The first command runs a fixed regression selection. The second filters web suite paths by regular expression. The last two commands attempt the non-web group and the whole inventory respectively. The [audit runner](./tests/upstream/run.mjs) writes `summary.json` and numbered Jest logs and JSON files in `.bench/upstream/{focused,web,remaining,repository}/`. A crash or timeout triggers a retry in smaller batches to isolate the offending file. Set `REBIT_SUITE_TIMEOUT` in milliseconds to change the 120 second per-process limit. The command exits nonzero for failures, setup errors, timeouts and crashes.

Jest maps [React imports](./tests/upstream/entries.cjs) to a CommonJS bundle of Rebit’s release build. Each fresh module registry gets a new Wasm instance. Unsupported React entry points fail resolution. The harness uses React's test helpers, the scheduler mock and Rebit's own `act`. The mock controls when Rebit yields between components. The Chrome client and recovery checks exercise the release modules with native image loading, events, microtasks and timers. They also cover urgent updates overtaking transitions. The upstream runner uses [stable production flags](./tests/upstream/flags.cjs), skips gated cases and omits development console checks. The Jest processes use a fixed 768 KiB V8 stack budget because the upstream recursion test can intermittently complete without overflowing on Node 27 alpha. This setting applies only to tests.

For a release benchmark, run `bun run test` and `bun run test:react:web` first. The web gate requires every enabled case to pass with no suite errors, crashes or timeouts. Upstream skips stay visible. The 211 other repository suites are tracked separately.

The [audit](./tests/upstream/RESULTS.md) separates passes with and without Jest assertions. Some tests exercise the test environment or depend on React internals. After running both groups, use `bun run test:react:report --write` to refresh the audit and the [homepage counts](./tests/upstream/summary.json).

## How it works

The [MoonBit core](./core/) owns the mounted tree, hook slots, queues and reactive graph. Stable lists are patched in place. Contiguous keyed deletions shift the surviving suffix. Other order changes use a longest increasing subsequence of retained indices to minimize DOM range moves. A function component owns the range of its rendered children. In ordinary JSX, fragment boundaries and empty results use [detached markers](./src/markers.ts) so they add no text nodes to the visible DOM. Unmounting tears down subscriptions even when a whole list can be cleared in one DOM operation.

The [commit phase](./src/lifecycle.ts) retries failed renders before attaching refs or running layout effects. A class error boundary can recover with `getDerivedStateFromError` and report the error in `componentDidCatch`. The [Suspense implementation](./src/suspense.ts) tracks pending promises per boundary, coordinates retries across siblings and keeps a committed view interactive during a suspended transition. The [form implementation](./src/forms.ts) coordinates pending status and resets with action completion. `useActionState` runs queued actions in dispatch order.

The [host adapter](./src/runtime.ts) passes objects, props, functions and nodes as `externref`, creates DOM nodes and applies property changes. A list that fills a compiled element uses the end of that element as its boundary. Lists with fixed siblings still use an anchor. When no old children survive a keyed replacement, the renderer skips move planning and can clear an exclusively owned list in one operation.

On an initial run of four or more compiled, keyed templates, MoonBit can represent the list with one record holding the ordered roots and view descriptors. Direct cells and delegated events work on these roots. A nested subtree, tracked binding or general reorder expands the list into individual instances without replacing its DOM. A swap, contiguous deletion, append or full replacement can keep the compact representation. Ordinary template arrays still share registration callbacks and empty child storage.

For `keyed()` lists of compiled templates, the slot retains the last rendered view snapshot. The adapter compares descriptor identities in JavaScript and reports a stable prefix, verified exchange or contiguous deletion to MoonBit. A full replacement also checks for shared keys before disposing anything. This keeps the number of Wasm imports for an append independent of the retained prefix length, while the JavaScript scan remains linear. Ordinary arrays, components and mixed lists use normal reconciliation.

The [reactive graph](./core/signals.mbt) reuses dependency records in read order and disconnects unused sources after each run. A scalar DOM binding with one dependency reads that source directly after the first tracked read. Computed text bindings skip writes when their source version stays unchanged. The first pending direct cell write notifies MoonBit. Subsequent writes link the cells into the same queue, which the scheduler commits before effects run. Bound MoonBit closures connect signal accessors and root methods to their owning state. There is no global table of numbered JS handles.

## Reading the eight-build baseline

Run benchmarks on an idle machine. The runner serves production bundles over loopback, rotates the eight implementations in Chrome, checks DOM content and node identity, and records timing from a synthetic click through the main-thread paint. The separate scripting estimate includes JavaScript and Wasm. Cold first paint and heap snapshots use fresh contexts. See the [method and measurements](./results/README.md) for limitations.

React, Preact compatibility and both Rebit React builds share the same source. The three signal builds share a separate implementation. The compiler comparison uses paired standard and compiled builds from the same run with byte-identical Wasm cores. SolidJS uses its compiler and native primitives. The compiler plugin in this baseline targets SolidJS 1.x. Relative timings describe these applications on this machine. A JavaScript build of the same MoonBit core would be needed to isolate the backend's contribution.


The [original six-build report](./results/baseline/README.md) and [first compiler report](./results/compiler/README.md) are archived separately. The [diagnostic replay](./results/compiler/counter-trace.json) records the single-counter slowdown in the earlier builds. Each of four compiled samples included an 8–12.5 ms minor GC pause. The matching standard samples had none. New runs record main-thread GC time in each sample. GC can overlap scripting, so the two durations should never be added.

Use the dashboard's reference selector to compare against SolidJS or any other build. Compare the standard and compiled columns within the same run to avoid mixing browser sessions. The [host call audit](./results/host-calls.json) checks SHA-256 hashes against the benchmark bundles, then instruments the Wasm host imports on separate pages. It counts calls for a 10,000-row mount, a 10% update and a single counter update in a grid of 10,000. A single import can perform several DOM operations. The audit excludes JS-to-Wasm calls and closure creation.

The main suite tests the first click after mounting 10,000 counters. The [paired replay](./results/counter-comparison.json) alternates the archived and current compiled production builds through the same full workload and records that click. The separate [steady-state test](./results/counter-steady.json) mounts the grid once per build, warms it up and then clicks the same counter repeatedly. It checks every counter after each measured frame and uses the same trace analysis. These two diagnostics are separate from the 30-round comparison.
